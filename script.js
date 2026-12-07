"use strict";

/* ==========================================================
   Weather site logic
   1. Settings and lookup tables
   2. Page elements
   3. Small helper functions
   4. Talking to the API (fetch)
   5. Drawing the page (render)
   6. Events and start-up
   ========================================================== */


/* ---------- 1. Settings and lookup tables ---------- */

// Open-Meteo: free, no API key needed.
const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search"; // city name -> latitude/longitude
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";          // latitude/longitude -> weather

// Shown on the very first visit, before the user has searched for anything.
const DEFAULT_PLACE = { name: "Delhi", country: "India", latitude: 28.6139, longitude: 77.209 };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June",
                "July", "August", "September", "October", "November", "December"];

// The API describes weather as a number (a WMO weather code).
// Each code maps to [description, icon, sky theme]. Snow uses the "rain" theme.
const WEATHER_CODES = {
  0: ["Clear sky", "☀️", "clear-day"],
  1: ["Mainly clear", "🌤️", "clear-day"],
  2: ["Partly cloudy", "⛅", "clear-day"],
  3: ["Overcast", "☁️", "cloudy"],
  45: ["Fog", "🌫️", "cloudy"],
  48: ["Rime fog", "🌫️", "cloudy"],
  51: ["Light drizzle", "🌦️", "rain"],
  53: ["Drizzle", "🌦️", "rain"],
  55: ["Heavy drizzle", "🌧️", "rain"],
  56: ["Freezing drizzle", "🌧️", "rain"],
  57: ["Heavy freezing drizzle", "🌧️", "rain"],
  61: ["Light rain", "🌧️", "rain"],
  63: ["Rain", "🌧️", "rain"],
  65: ["Heavy rain", "🌧️", "rain"],
  66: ["Light freezing rain", "🌧️", "rain"],
  67: ["Heavy freezing rain", "🌧️", "rain"],
  71: ["Light snow", "🌨️", "rain"],
  73: ["Snow", "🌨️", "rain"],
  75: ["Heavy snow", "❄️", "rain"],
  77: ["Snow grains", "🌨️", "rain"],
  80: ["Light showers", "🌦️", "rain"],
  81: ["Showers", "🌧️", "rain"],
  82: ["Heavy showers", "🌧️", "rain"],
  85: ["Light snow showers", "🌨️", "rain"],
  86: ["Heavy snow showers", "🌨️", "rain"],
  95: ["Thunderstorm", "⛈️", "rain"],
  96: ["Thunderstorm with hail", "⛈️", "rain"],
  99: ["Thunderstorm with heavy hail", "⛈️", "rain"],
};


/* ---------- 2. Page elements ---------- */

const app = document.getElementById("app");
const form = document.getElementById("search-form");
const cityInput = document.getElementById("city-input");
const statusEl = document.getElementById("status");
const sunEl = document.getElementById("sun");
const sunPathEl = document.querySelector(".travelled");
const forecastEl = document.getElementById("forecast");
const unitRadios = document.querySelectorAll('input[name="unit"]');

// What we are currently showing: { place, data }. null until the first load finishes.
let current = null;
// "celsius" or "fahrenheit". The API always gives Celsius; we convert when displaying.
let unit = "celsius";
// Counts requests so a slow, older response can never overwrite a newer one.
let latestRequest = 0;


/* ---------- 3. Small helper functions ---------- */

// Put text into the element with this id. textContent is safe: it never runs HTML.
function setText(id, text) {
  document.getElementById(id).textContent = text;
}

// Change what the page shows (CSS reacts to data-state) and set the message.
function setState(state, message = "") {
  app.dataset.state = state;
  statusEl.textContent = message;
}

// Look up a weather code. Unknown codes get a safe default instead of crashing.
function describe(code) {
  const entry = WEATHER_CODES[code] || ["Unknown", "🌡️", "cloudy"];
  return { text: entry[0], icon: entry[1], sky: entry[2] };
}

// Format a Celsius value for display in the chosen unit, e.g. 24.4 -> "24°".
function showTemp(celsius) {
  const value = unit === "fahrenheit" ? celsius * 9 / 5 + 32 : celsius;
  return (Math.round(value) || 0) + "°"; // "|| 0" turns -0 into 0
}

// "2026-12-07T10:45" -> a Date for that calendar day.
function parseDate(isoText) {
  const [year, month, day] = isoText.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day);
}

// "2026-12-07T10:45" -> 645 (minutes since midnight)
function toMinutes(isoText) {
  return Number(isoText.slice(11, 13)) * 60 + Number(isoText.slice(14, 16));
}

// Remember things in the browser. Storage can be blocked, so never let it break the site.
function saveSetting(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    /* ignore: the site works without saved settings */
  }
}

function readSetting(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch (error) {
    return null;
  }
}


/* ---------- 4. Talking to the API ---------- */

// Request a URL and return its JSON. Throws an error if the server says no.
async function fetchJSON(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("The server answered with status " + response.status);
  }
  return response.json();
}

// Step 1: turn a city name into coordinates. Returns null if nothing matches.
async function findCity(query) {
  const url = `${GEOCODING_URL}?name=${encodeURIComponent(query)}&count=1&language=en&format=json`;
  const data = await fetchJSON(url);
  if (!data.results || data.results.length === 0) {
    return null;
  }
  const match = data.results[0];
  return {
    name: match.name,
    country: match.country || "",
    latitude: match.latitude,
    longitude: match.longitude,
  };
}

// Step 2: get the weather for coordinates.
function getWeather(place) {
  const params = new URLSearchParams({
    latitude: place.latitude,
    longitude: place.longitude,
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
    wind_speed_unit: "kmh",
    timezone: "auto", // times come back in the city's own time zone
    forecast_days: 5,
  });
  return fetchJSON(`${FORECAST_URL}?${params}`);
}

// Fetch the weather for a place, then draw it.
async function loadPlace(place) {
  const requestId = ++latestRequest;
  setState("loading", `Loading weather for ${place.name}…`);

  try {
    const data = await getWeather(place);
    if (requestId !== latestRequest) return; // a newer search has started; drop this result

    current = { place, data };
    saveSetting("place", place);
    render();
    app.dataset.loaded = "true"; // from now on, loading dims the old data instead of hiding it
    setState("ready");
  } catch (error) {
    if (requestId !== latestRequest) return;
    showError(error);
  }
}

function showError(error) {
  // When the network itself fails, fetch() throws a TypeError.
  if (error instanceof TypeError) {
    setState("error", "Can't reach the weather service. Check your internet connection and try again.");
  } else {
    setState("error", "The weather service returned an error. Try again in a moment.");
  }
}


/* ---------- 5. Drawing the page ---------- */

function render() {
  const { place, data } = current;
  const now = data.current;
  const daily = data.daily;
  const isDay = now.is_day === 1;
  const weather = describe(now.weather_code);

  // Sky colours: at night always use the night theme.
  document.body.dataset.sky = isDay ? weather.sky : "night";

  // Header and big temperature
  setText("city", place.country ? `${place.name}, ${place.country}` : place.name);
  const today = parseDate(now.time);
  const dateEl = document.getElementById("date");
  dateEl.textContent = `${DAYS[today.getDay()]} ${today.getDate()} ${MONTHS[today.getMonth()]}`;
  dateEl.setAttribute("datetime", now.time.slice(0, 10));
  setText("temp", showTemp(now.temperature_2m));
  setText("condition", weather.text);
  setText("condition-icon", !isDay && now.weather_code <= 1 ? "🌙" : weather.icon);

  // Details
  setText("feels", showTemp(now.apparent_temperature));
  setText("humidity", Math.round(now.relative_humidity_2m) + "%");
  setText("wind", Math.round(now.wind_speed_10m) + " km/h");
  const rainChance = daily.precipitation_probability_max[0];
  setText("rain", rainChance == null ? "Not available" : rainChance + "%");

  drawSun(now.time, daily.sunrise[0], daily.sunset[0], isDay);
  renderForecast();
}

// Place the sun on the arc according to the time between sunrise and sunset.
function drawSun(nowTime, sunrise, sunset, isDay) {
  setText("sunrise", sunrise.slice(11, 16));
  setText("sunset", sunset.slice(11, 16));

  const rise = toMinutes(sunrise);
  const set = toMinutes(sunset);
  const nowMinutes = toMinutes(nowTime);

  // progress: 0 = sunrise, 1 = sunset (kept between 0 and 1)
  const progress = set > rise ? Math.min(1, Math.max(0, (nowMinutes - rise) / (set - rise))) : 0;

  // The arc is half a circle: centre (160, 150), radius 140.
  // Angle goes from 180 degrees (sunrise, left) to 0 degrees (sunset, right).
  const angle = Math.PI * (1 - progress);
  sunEl.setAttribute("cx", (160 + 140 * Math.cos(angle)).toFixed(1));
  sunEl.setAttribute("cy", (150 - 140 * Math.sin(angle)).toFixed(1));
  sunPathEl.style.setProperty("--p", (progress * 100).toFixed(1));

  // The sun is only drawn while it is up.
  sunEl.style.display = isDay ? "" : "none";
}

// Five rows: day, icon, low, bar, high. All bars share one scale so days can be compared.
function renderForecast() {
  const daily = current.data.daily;
  const lows = daily.temperature_2m_min;
  const highs = daily.temperature_2m_max;

  const scaleStart = Math.min(...lows);
  const scaleLength = Math.max(Math.max(...highs) - scaleStart, 1);

  // Only numbers and our own text go into this HTML, never text typed by the user.
  forecastEl.innerHTML = daily.time.map((dateText, i) => {
    const info = describe(daily.weather_code[i]);
    const dayName = i === 0 ? "Today" : DAYS[parseDate(dateText).getDay()].slice(0, 3);

    const barLength = Math.max(((highs[i] - lows[i]) / scaleLength) * 100, 6);
    const barStart = Math.min(((lows[i] - scaleStart) / scaleLength) * 100, 100 - barLength);

    return `
      <li>
        <span class="day">${dayName}<span class="sr-only">, ${info.text}</span></span>
        <span class="icon" aria-hidden="true">${info.icon}</span>
        <span class="lo"><span class="sr-only">Low </span>${showTemp(lows[i])}</span>
        <span class="range" style="--lo: ${barStart.toFixed(1)}%; --span: ${barLength.toFixed(1)}%"></span>
        <span class="hi"><span class="sr-only">High </span>${showTemp(highs[i])}</span>
      </li>`;
  }).join("");
}


/* ---------- 6. Events and start-up ---------- */

// Search: look up the city, then load its weather.
form.addEventListener("submit", async (event) => {
  event.preventDefault(); // stop the browser from reloading the page
  const query = cityInput.value.trim();
  if (!query) return;

  const requestId = ++latestRequest;
  setState("loading", `Searching for “${query}”…`);

  try {
    const place = await findCity(query);
    if (requestId !== latestRequest) return;

    if (!place) {
      setState("error", `No city found for “${query}”. Check the spelling or try a larger nearby city.`);
      return;
    }
    cityInput.value = "";
    loadPlace(place);
  } catch (error) {
    if (requestId !== latestRequest) return;
    showError(error);
  }
});

// °C / °F: convert the data we already have, no new request needed.
unitRadios.forEach((radio) => {
  radio.addEventListener("change", () => {
    unit = radio.value;
    saveSetting("unit", unit);
    if (current) render();
  });
});

// Start-up: restore the saved unit and city, or fall back to the defaults.
unit = readSetting("unit") === "fahrenheit" ? "fahrenheit" : "celsius";
document.getElementById(unit === "fahrenheit" ? "unit-f" : "unit-c").checked = true;

const savedPlace = readSetting("place");
const hasValidSavedPlace = savedPlace && typeof savedPlace.latitude === "number" && typeof savedPlace.longitude === "number";
loadPlace(hasValidSavedPlace ? savedPlace : DEFAULT_PLACE);
