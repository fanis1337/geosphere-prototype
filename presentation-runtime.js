"use strict";

(function () {
  const DEFAULT_IDLE_SECONDS = 60;

  async function fetchChecked(url, type = "json") {
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    try {
      return type === "text" ? await response.text() : await response.json();
    } catch (error) {
      throw new Error(`${url}: некорректный ${type === "text" ? "текст" : "JSON"} (${error.message})`);
    }
  }

  function validateCore(slides, countries, registry = null) {
    const errors = [];
    if (!slides || !Array.isArray(slides.slides)) errors.push("slides.json: отсутствует массив slides");
    else {
      if (slides.slides.length !== 18) errors.push(`slides.json: ожидается 18 слайдов, найдено ${slides.slides.length}`);
      const ids = new Set();
      const sourceIds = new Set((registry?.sources || []).map(source => source.id));
      slides.slides.forEach((slide, index) => {
        if (!slide?.id || !slide?.title || !slide?.camera) errors.push(`Слайд ${index + 1}: нет id, title или camera`);
        if (slide?.id && ids.has(slide.id)) errors.push(`Слайды: повторяющийся id ${slide.id}`);
        ids.add(slide?.id);
        const camera = slide?.camera;
        if (camera && [camera.x, camera.y, camera.width, camera.height].some(value => !Number.isFinite(value))) {
          errors.push(`Слайд ${index + 1}: некорректная камера`);
        }
        if (registry) (slide.sourceIds || []).forEach(id => { if (!sourceIds.has(id)) errors.push(`Слайд ${index + 1}: неизвестный источник ${id}`); });
      });
    }
    if (!countries || typeof countries.countries !== "object") errors.push("countries.json: отсутствует объект countries");
    else Object.entries(countries.countries).forEach(([iso, country]) => {
      if (!/^[A-Z]{3}$/.test(iso)) errors.push(`Досье: некорректный ISO ${iso}`);
      ["officialName", "capital", "flag", "asOf"].forEach(field => {
        if (!country?.[field]) errors.push(`Досье ${iso}: отсутствует ${field}`);
      });
      if (!Array.isArray(country?.sources) || !country.sources.length) errors.push(`Досье ${iso}: нет источников`);
    });
    return errors;
  }

  function validateAtlas(atlas, registry) {
    const errors = [];
    if (!Array.isArray(atlas?.layers) || !Array.isArray(atlas?.objects)) return ["atlas-data.json: отсутствуют layers или objects"];
    const layerIds = new Set(atlas.layers.map(layer => layer.id));
    const sourceIds = new Set((registry?.sources || []).map(source => source.id));
    const objectIds = new Set();
    const checkCoordinates = (value, depth = 0) => {
      if (!Array.isArray(value)) return false;
      if (value.length === 2 && value.every(Number.isFinite)) return value[0] >= -180 && value[0] <= 180 && value[1] >= -90 && value[1] <= 90;
      return depth < 5 && value.every(item => checkCoordinates(item, depth + 1));
    };
    atlas.objects.forEach((object, index) => {
      ["id", "layer", "name", "geometry", "interval", "description", "metrics", "sourceIds"].forEach(field => {
        if (object?.[field] == null) errors.push(`Объект ${index + 1}: отсутствует ${field}`);
      });
      if (objectIds.has(object.id)) errors.push(`Атлас: повторяющийся id ${object.id}`);
      objectIds.add(object.id);
      if (!layerIds.has(object.layer)) errors.push(`${object.id}: неизвестный слой ${object.layer}`);
      if (!checkCoordinates(object.geometry?.coordinates)) errors.push(`${object.id}: некорректные координаты`);
      (object.sourceIds || []).forEach(id => { if (!sourceIds.has(id)) errors.push(`${object.id}: неизвестный источник ${id}`); });
    });
    atlas.objects.forEach(object => (object.relatedIds || []).forEach(id => { if (!objectIds.has(id)) errors.push(`${object.id}: неизвестный связанный объект ${id}`); }));
    return errors;
  }

  class IdleController {
    constructor({ seconds = DEFAULT_IDLE_SECONDS, onIdle }) {
      this.delay = Math.max(5, Number(seconds) || DEFAULT_IDLE_SECONDS) * 1000;
      this.onIdle = onIdle;
      this.timer = 0;
      this.events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"];
      this.reset = this.reset.bind(this);
    }
    start() {
      this.events.forEach(type => window.addEventListener(type, this.reset, { passive: true, capture: true }));
      this.reset();
    }
    reset() {
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.onIdle?.(), this.delay);
    }
    stop() {
      window.clearTimeout(this.timer);
      this.events.forEach(type => window.removeEventListener(type, this.reset, { capture: true }));
    }
  }

  class AudioController {
    constructor(config, elements) {
      this.config = config || {};
      this.button = elements.button;
      this.range = elements.range;
      this.status = elements.status;
      this.audio = null;
      this.enabled = localStorage.getItem("atlas-audio-enabled") === "true";
      const storedValue = localStorage.getItem("atlas-audio-volume");
      const stored = storedValue === null ? Number.NaN : Number(storedValue);
      this.volume = Number.isFinite(stored) ? Math.min(1, Math.max(0, stored)) : Number(this.config.defaultVolume ?? .35);
    }
    async init() {
      this.range.value = String(Math.round(this.volume * 100));
      const src = String(this.config.src || "").trim();
      if (!src) return this.setUnavailable("Музыка не добавлена");
      if (/^(https?:)?\/\//i.test(src)) return this.setUnavailable("Разрешён только локальный аудиофайл");
      if (!src.startsWith("data:")) {
        try {
          const probe = await fetch(src, { method: "HEAD" });
          if (!probe.ok) throw new Error(`HTTP ${probe.status}`);
        } catch {
          return this.setUnavailable("Локальный аудиофайл не найден");
        }
      }
      this.audio = new Audio(src);
      this.audio.loop = true;
      this.audio.preload = "metadata";
      this.audio.volume = this.volume;
      this.button.disabled = false;
      this.range.disabled = false;
      this.button.addEventListener("click", () => this.toggle());
      this.range.addEventListener("input", () => this.setVolume(Number(this.range.value) / 100));
      this.updateLabel(false);
      // Воспроизведение намеренно не запускается здесь: нужен явный жест пользователя.
    }
    setUnavailable(message) {
      this.button.disabled = true;
      this.range.disabled = true;
      this.button.textContent = "Аудио недоступно";
      this.status.textContent = message;
      this.status.hidden = false;
    }
    async toggle() {
      if (!this.audio) return;
      if (this.audio.paused) {
        try {
          await this.audio.play();
          this.enabled = true;
        } catch {
          this.enabled = false;
          this.status.textContent = "Браузер заблокировал воспроизведение";
          this.status.hidden = false;
        }
      } else {
        this.audio.pause();
        this.enabled = false;
      }
      localStorage.setItem("atlas-audio-enabled", String(this.enabled));
      this.updateLabel(!this.audio.paused);
    }
    setVolume(value) {
      this.volume = Math.min(1, Math.max(0, value));
      if (this.audio) this.audio.volume = this.volume;
      localStorage.setItem("atlas-audio-volume", String(this.volume));
      this.status.hidden = true;
    }
    updateLabel(playing) {
      this.button.textContent = playing ? "Выключить звук" : "Включить звук";
      this.button.setAttribute("aria-pressed", String(playing));
      this.status.hidden = true;
    }
  }

  function showLoadError(container, error, retry) {
    container.classList.add("has-error");
    const title = container.querySelector("b");
    const detail = container.querySelector("small");
    const button = container.querySelector("button");
    title.textContent = "Не удалось открыть презентацию";
    detail.textContent = error?.message || "Проверьте локальные файлы и повторите попытку.";
    button.hidden = false;
    button.onclick = retry;
  }

  async function registerServiceWorker() {
    if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) return false;
    try {
      await navigator.serviceWorker.register("service-worker.js");
      return true;
    } catch (error) {
      console.warn("Service Worker не зарегистрирован:", error);
      return false;
    }
  }

  window.PresentationRuntime = { AudioController, IdleController, fetchChecked, registerServiceWorker, showLoadError, validateAtlas, validateCore };
})();
