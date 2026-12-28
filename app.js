const API = "https://api.open-meteo.com/v1/forecast";
const GEO_API = "https://geocoding-api.open-meteo.com/v1/search";
const STORAGE_KEY = "weather-app-state-v1";

const state = {
  cities: [],
  activeId: null,
  weather: new Map(),
  loading: false,
  searchTimer: null,
  searchResults: [],
  selectedSuggestion: null
};

const $ = (id) => document.getElementById(id);
const elements = {
  tabs: $("cityTabs"), refresh: $("refreshButton"), add: $("addCityButton"),
  loading: $("loadingState"), error: $("errorState"), errorMessage: $("errorMessage"),
  content: $("weatherContent"), empty: $("emptyState"), modal: $("cityModal"),
  input: $("cityInput"), form: $("cityForm"), suggestions: $("suggestions"),
  cityError: $("cityError"), submit: $("submitCityButton"), toast: $("toast")
};

function makeId() {
  return (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    cities: state.cities, activeId: state.activeId
  }));
}
function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (saved && Array.isArray(saved.cities)) {
      state.cities = saved.cities.filter(c => c && typeof c.name === "string" && Number.isFinite(c.latitude) && Number.isFinite(c.longitude));
      state.activeId = saved.activeId;
      if (!state.cities.some(c => c.id === state.activeId)) state.activeId = state.cities[0]?.id || null;
      return true;
    }
  } catch (error) {
    console.warn("Не удалось прочитать сохранённые города:", error);
  }
  return false;
}
function activeCity() { return state.cities.find(c => c.id === state.activeId) || null; }
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch]));
}
function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.remove("hidden");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => elements.toast.classList.add("hidden"), 2800);
}
function setView(view) {
  elements.loading.classList.toggle("hidden", view !== "loading");
  elements.error.classList.toggle("hidden", view !== "error");
  elements.content.classList.toggle("hidden", view !== "success");
  elements.empty.classList.toggle("hidden", view !== "empty");
}
function renderTabs() {
  elements.tabs.innerHTML = "";
  state.cities.forEach(city => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `city-tab${city.id === state.activeId ? " active" : ""}`;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(city.id === state.activeId));
    button.innerHTML = `<span class="tab-pin">⌖</span>${escapeHtml(city.name)}<span class="remove-city" role="button" tabindex="0" aria-label="Удалить ${escapeHtml(city.name)}" title="Удалить город">×</span>`;
    button.addEventListener("click", event => {
      if (event.target.classList.contains("remove-city")) {
        event.stopPropagation();
        removeCity(city.id);
        return;
      }
      state.activeId = city.id;
      saveState(); renderTabs(); loadWeather();
    });
    button.querySelector(".remove-city").addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); removeCity(city.id); }
    });
    elements.tabs.appendChild(button);
  });
}
function removeCity(id) {
  const city = state.cities.find(c => c.id === id);
  if (!city) return;
  state.cities = state.cities.filter(c => c.id !== id);
  state.weather.delete(id);
  if (state.activeId === id) state.activeId = state.cities[0]?.id || null;
  saveState(); renderTabs();
  if (state.activeId) loadWeather(); else setView("empty");
  showToast(`Город «${city.name}» удалён`);
}
function weatherInfo(code, isDay = true) {
  const map = {
    0: ["Ясно", isDay ? "☀" : "☾"], 1: ["Преимущественно ясно", isDay ? "🌤" : "☾"],
    2: ["Переменная облачность", "⛅"], 3: ["Пасмурно", "☁"],
    45: ["Туман", "🌫"], 48: ["Изморозь", "🌫"],
    51: ["Лёгкая морось", "🌦"], 53: ["Морось", "🌦"], 55: ["Сильная морось", "🌧"],
    56: ["Ледяная морось", "🌧"], 57: ["Сильная ледяная морось", "🌧"],
    61: ["Небольшой дождь", "🌦"], 63: ["Дождь", "🌧"], 65: ["Сильный дождь", "🌧"],
    66: ["Ледяной дождь", "🌧"], 67: ["Сильный ледяной дождь", "🌧"],
    71: ["Небольшой снег", "🌨"], 73: ["Снег", "❄"], 75: ["Сильный снег", "❄"],
    77: ["Снежные зёрна", "🌨"], 80: ["Ливень", "🌦"], 81: ["Ливень", "🌧"],
    82: ["Сильный ливень", "⛈"], 85: ["Снегопад", "🌨"], 86: ["Сильный снегопад", "❄"],
    95: ["Гроза", "⛈"], 96: ["Гроза с градом", "⛈"], 99: ["Сильная гроза с градом", "⛈"]
  };
  return map[code] || ["Нет данных", "·"];
}
function formatDate(dateString, options) {
  return new Intl.DateTimeFormat("ru-RU", options).format(new Date(`${dateString}T12:00:00`));
}
function formatUpdated() {
  return new Intl.DateTimeFormat("ru-RU", { hour:"2-digit", minute:"2-digit" }).format(new Date());
}
async function fetchWeather(city) {
  const url = new URL(API);
  url.search = new URLSearchParams({
    latitude: city.latitude, longitude: city.longitude,
    current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    forecast_days: "3", timezone: "auto"
  });
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Сервис погоды вернул ошибку (${response.status}).`);
  const data = await response.json();
  if (!data.current || !data.daily || !Array.isArray(data.daily.time)) throw new Error("Сервис вернул неполные данные о погоде.");
  return data;
}
async function loadWeather() {
  const city = activeCity();
  if (!city) { setView("empty"); return; }
  state.loading = true; elements.refresh.disabled = true; setView("loading");
  try {
    const data = await fetchWeather(city);
    state.weather.set(city.id, data);
    renderWeather(city, data);
    setView("success");
  } catch (error) {
    console.error(error);
    elements.errorMessage.textContent = error instanceof TypeError
      ? "Не удалось связаться с сервером. Проверьте интернет-соединение и повторите запрос."
      : (error.message || "Попробуйте ещё раз.");
    setView("error");
  } finally {
    state.loading = false; elements.refresh.disabled = false;
  }
}
function renderWeather(city, data) {
  const current = data.current;
  const info = weatherInfo(current.weather_code, current.is_day === 1);
  $("locationLabel").textContent = city.kind === "current" ? "ТЕКУЩЕЕ МЕСТОПОЛОЖЕНИЕ" : "ВЫБРАННЫЙ ГОРОД";
  $("cityName").textContent = city.kind === "current" ? "Текущее местоположение" : city.name;
  $("updatedAt").textContent = `Обновлено в ${formatUpdated()}`;
  $("currentIcon").textContent = info[1];
  $("currentTemp").textContent = Math.round(current.temperature_2m);
  $("currentDescription").textContent = info[0];
  $("feelsLike").textContent = `Ощущается как ${Math.round(current.apparent_temperature)}°`;
  $("metricFeels").textContent = `${Math.round(current.apparent_temperature)}°`;
  $("metricWind").textContent = `${Math.round(current.wind_speed_10m)} км/ч`;
  $("metricHumidity").textContent = `${Math.round(current.relative_humidity_2m)}%`;
  $("metricRain").textContent = `${Math.round(data.daily.precipitation_probability_max[0] ?? 0)}%`;
  $("forecastGrid").innerHTML = data.daily.time.map((date, index) => {
    const day = index === 0 ? "Сегодня" : index === 1 ? "Завтра" : formatDate(date, { weekday:"long" });
    const dayInfo = weatherInfo(data.daily.weather_code[index]);
    return `<article class="forecast-card">
      <div><div class="forecast-day">${day}</div><div class="forecast-date">${formatDate(date, { day:"numeric", month:"long" })}</div></div>
      <div class="forecast-symbol" aria-label="${escapeHtml(dayInfo[0])}">${dayInfo[1]}</div>
      <div><div class="forecast-temps">${Math.round(data.daily.temperature_2m_max[index])}° <span>${Math.round(data.daily.temperature_2m_min[index])}°</span></div><div class="forecast-desc">${escapeHtml(dayInfo[0])}</div></div>
    </article>`;
  }).join("");
}
function openModal() {
  elements.modal.classList.remove("hidden");
  elements.input.value = ""; elements.cityError.textContent = "";
  elements.suggestions.classList.add("hidden"); state.selectedSuggestion = null;
  setTimeout(() => elements.input.focus(), 50);
}
function closeModal() { elements.modal.classList.add("hidden"); }
async function searchCities(query) {
  const url = new URL(GEO_API);
  url.search = new URLSearchParams({ name: query, count: "7", language: "ru", format: "json" });
  const response = await fetch(url);
  if (!response.ok) throw new Error("Не удалось выполнить поиск города.");
  const data = await response.json();
  return data.results || [];
}
function renderSuggestions(results) {
  state.searchResults = results;
  elements.suggestions.innerHTML = "";
  if (!results.length) {
    elements.suggestions.innerHTML = '<div class="suggestion">Город не найден. Проверьте название.</div>';
    elements.suggestions.classList.remove("hidden");
    return;
  }
  results.forEach((place, index) => {
    const button = document.createElement("button");
    button.type = "button"; button.className = "suggestion"; button.setAttribute("role", "option");
    const location = [place.admin1, place.country].filter(Boolean).join(", ");
    button.innerHTML = `${escapeHtml(place.name)}<small>${escapeHtml(location)}</small>`;
    button.addEventListener("click", () => selectSuggestion(index));
    elements.suggestions.appendChild(button);
  });
  elements.suggestions.classList.remove("hidden");
}
function selectSuggestion(index) {
  const place = state.searchResults[index];
  if (!place) return;
  state.selectedSuggestion = place;
  elements.input.value = place.name;
  elements.suggestions.classList.add("hidden");
  elements.cityError.textContent = "";
}
elements.input.addEventListener("input", () => {
  state.selectedSuggestion = null;
  const query = elements.input.value.trim();
  elements.cityError.textContent = "";
  clearTimeout(state.searchTimer);
  if (query.length < 2) { elements.suggestions.classList.add("hidden"); return; }
  state.searchTimer = setTimeout(async () => {
    try { renderSuggestions(await searchCities(query)); }
    catch (error) { elements.cityError.textContent = "Не удалось выполнить поиск. Проверьте подключение к интернету."; }
  }, 300);
});
elements.form.addEventListener("submit", async event => {
  event.preventDefault();
  elements.cityError.textContent = "";
  const query = elements.input.value.trim();
  if (!state.selectedSuggestion) {
    try {
      const results = await searchCities(query);
      if (!results.length) { elements.cityError.textContent = "Такой город не найден. Выберите город из списка."; renderSuggestions([]); return; }
      if (results.length === 1) state.selectedSuggestion = results[0];
      else { renderSuggestions(results); elements.cityError.textContent = "Выберите город из выпадающего списка."; return; }
    } catch (error) { elements.cityError.textContent = "Ошибка поиска. Проверьте интернет-соединение."; return; }
  }
  const place = state.selectedSuggestion;
  const duplicate = state.cities.find(c => Math.abs(c.latitude - place.latitude) < .01 && Math.abs(c.longitude - place.longitude) < .01);
  if (duplicate) {
    state.activeId = duplicate.id; saveState(); renderTabs(); closeModal(); loadWeather(); showToast("Этот город уже добавлен"); return;
  }
  const city = { id: makeId(), name: place.name, country: place.country || "", latitude: place.latitude, longitude: place.longitude, kind: "city" };
  state.cities.push(city); state.activeId = city.id;
  saveState(); renderTabs(); closeModal(); loadWeather(); showToast(`Город «${city.name}» добавлен`);
});
async function initialize() {
  const hasSaved = loadState();
  if (hasSaved && state.cities.length) {
    renderTabs(); loadWeather(); return;
  }
  // При первом открытии запрашиваем геолокацию. При отказе предлагаем ручной ввод.
  if (!navigator.geolocation) { showLocationFallback("Ваш браузер не поддерживает определение геопозиции."); return; }
  setView("loading");
  navigator.geolocation.getCurrentPosition(async position => {
    const city = {
      id: makeId(), name: "Текущее местоположение", latitude: position.coords.latitude,
      longitude: position.coords.longitude, kind: "current"
    };
    state.cities = [city]; state.activeId = city.id; saveState(); renderTabs(); loadWeather();
  }, error => {
    const messages = {
      1: "Доступ к геопозиции запрещён. Добавьте город вручную.",
      2: "Не удалось определить местоположение. Добавьте город вручную.",
      3: "Время ожидания геолокации истекло. Добавьте город вручную."
    };
    showLocationFallback(messages[error.code] || "Не удалось определить местоположение. Добавьте город вручную.");
  }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
}
function showLocationFallback(message) {
  setView("empty");
  $("emptyState").querySelector("p").textContent = message;
  openModal();
}
elements.refresh.addEventListener("click", () => {
  if (activeCity()) { loadWeather(); showToast("Обновляем прогноз…"); }
});
elements.add.addEventListener("click", openModal);
$("emptyAddButton").addEventListener("click", openModal);
$("retryButton").addEventListener("click", loadWeather);
$("closeModalButton").addEventListener("click", closeModal);
elements.modal.addEventListener("click", event => { if (event.target === elements.modal) closeModal(); });
document.addEventListener("keydown", event => { if (event.key === "Escape") closeModal(); });
initialize();
