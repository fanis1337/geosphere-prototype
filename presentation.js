"use strict";

const SVG_NS = "http://www.w3.org/2000/svg";
const MAP_WIDTH = 2000;
const MAP_HEIGHT = 1000;

class GeopoliticalPresentation {
  constructor(root) {
    this.root = root;
    this.mapStage = root.querySelector("#map-stage");
    this.slideLayer = root.querySelector("#slide-layer");
    this.currentNumber = root.querySelector("#current-number");
    this.totalNumber = root.querySelector("#total-number");
    this.progress = root.querySelector("#progress");
    this.tooltip = root.querySelector("#country-tooltip");
    this.dossier = root.querySelector("#country-dossier");
    this.dossierPanel = root.querySelector(".country-dossier__panel");
    this.dossierContent = root.querySelector("#dossier-content");
    this.dossierClose = root.querySelector("#dossier-close");
    this.loading = root.querySelector("#loading");
    this.atlasPanel = root.querySelector("#atlas-panel");
    this.atlasButton = root.querySelector("#atlas-button");
    this.editorPanel = root.querySelector("#editor-panel");
    this.introScreen = root.querySelector("#intro-screen");
    this.introActive = true;
    this.introTimer = 0;
    this.dossierOpen = false;
    this.dossierHideTimer = 0;
    this.dossierReturnFocus = null;
    this.freeMode = false;
    this.freePan = null;
    this.freePanSuppressClick = false;
    this.index = 0;
    this.animationFrame = 0;
    this.sequenceTimers = [];
    this.atlas = null;
    this.atlasLoading = null;
    this.editor = null;
    this.editorOpen = false;
    this.currentCamera = { x: 0, y: 0, width: MAP_WIDTH, height: MAP_HEIGHT };
    this.introQuotes = [
      {
        text: "«Россия либо будет суверенной, либо её вообще не будет».",
        source: "Владимир Путин · интервью Медиакорпорации Китая · 6 июня 2018 года"
      },
      {
        text: "«Или страна является суверенной, или колонией».",
        source: "Владимир Путин · встреча с молодыми предпринимателями · 9 июня 2022 года"
      },
      {
        text: "«Безопасность одной страны не может быть обеспечена за счёт безопасности другой».",
        source: "Владимир Путин · пленарное заседание ПМЭФ · 7 июня 2024 года"
      }
    ];
  }

  async init() {
    const runtime = window.PresentationRuntime;
    if (!runtime) throw new Error("Не загружен модуль presentation-runtime.js");
    const embedded = window.__STANDALONE_DATA__;
    const [config, slideData, mapMarkup, countryData, sourcesRegistry] = embedded
      ? [embedded.config, embedded.slides, embedded.map, embedded.countries, embedded.sources]
      : await Promise.all([
          runtime.fetchChecked("app-config.json"),
          runtime.fetchChecked("slides.json"),
          runtime.fetchChecked("assets/world-map.svg", "text"),
          runtime.fetchChecked("countries.json"),
          runtime.fetchChecked("sources.json")
        ]);
    const validationErrors = runtime.validateCore(slideData, countryData, sourcesRegistry);
    if (validationErrors.length) throw new Error(validationErrors.slice(0, 5).join(" · "));
    this.config = config || {};
    this.data = slideData;
    this.countryProfiles = countryData.countries || {};
    this.sourcesRegistry = sourcesRegistry;
    this.mapStage.innerHTML = mapMarkup;
    this.svg = this.mapStage.querySelector("svg");
    this.overlays = this.svg.querySelector("#map-overlays");
    this.totalNumber.textContent = String(this.data.slides.length).padStart(2, "0");
    this.buildProgress();
    this.bindControls();
    this.bindFreeMapNavigation();
    this.bindMapTooltip();
    this.bindCountryDossiers();
    if (!window.EditorEngine) throw new Error("Не загружен модуль editor-engine.js");
    this.editor = new window.EditorEngine(this, this.editorPanel);
    this.goTo(0, true);
    requestAnimationFrame(() => this.loading.classList.add("hidden"));
    await this.initIntro();
    this.initRuntimeFeatures();
    this.platform.applySettings();
    runtime.registerServiceWorker();
    window.__presentation = this;
  }

  initRuntimeFeatures() {
    const runtime = window.PresentationRuntime;
    this.idleController = new runtime.IdleController({
      seconds: this.config.idleSeconds,
      onIdle: () => this.returnToIdleScreen()
    });
    this.idleController.start();
    this.audioController = new runtime.AudioController(this.config.audio, {
      button: this.root.querySelector("#audio-button"),
      range: this.root.querySelector("#audio-volume"),
      status: this.root.querySelector("#audio-status")
    });
    this.audioController.init();
  }

  async initIntro() {
    const store = await WorkspaceStore.open();
    this.platform = new Platform(this,store);
    await this.platform.restore();
    this.platform.route("menu");
  }

  returnToIdleScreen() {
    this.platform.sleep();
  }

  initIntroQuotesOnly() {
    window.clearInterval(this.introTimer);
    let quoteIndex = 0;
    const showQuote = () => {
      const quote = this.introQuotes[quoteIndex % this.introQuotes.length];
      const text = this.root.querySelector("#intro-quote-text");
      const source = this.root.querySelector("#intro-quote-source");
      text.textContent = quote.text;
      source.textContent = quote.source;
      text.classList.add("visible");
      source.classList.add("visible");
      quoteIndex += 1;
    };
    showQuote();
    this.introTimer = window.setInterval(showQuote, 17000);
  }

  buildProgress() {
    this.progress.replaceChildren();
    this.data.slides.forEach((slide, index) => {
      const button = document.createElement("button");
      button.className = "progress-dot";
      button.type = "button";
      button.setAttribute("aria-label", `Слайд ${index + 1}: ${slide.title}`);
      button.addEventListener("click", () => this.goTo(index));
      this.progress.append(button);
    });
  }

  bindControls() {
    this.root.querySelector("#prev-button").addEventListener("click", () => this.previous());
    this.root.querySelector("#next-button").addEventListener("click", () => this.next());
    this.root.querySelector("#free-mode-button").addEventListener("click", () => this.toggleFreeMode());
    this.atlasButton.addEventListener("click", () => this.toggleAtlas());
    this.root.querySelector("#editor-button").addEventListener("click", () => this.toggleEditor());
    this.root.querySelector("#fullscreen-button").addEventListener("click", () => this.toggleFullscreen());
    document.addEventListener("keydown", (event) => {
      if (this.introActive || document.querySelector("dialog[open]")) return;
      if (this.dossierOpen) {
        if (event.key === "Escape") { event.preventDefault(); this.closeDossier(); }
        return;
      }
      if (this.platform?.mode !== "player" || event.target.closest?.("#workspace")) return;
      if (this.editorOpen) {
        if (event.key === "Escape") { event.preventDefault(); this.editor.close(); }
        return;
      }
      if (event.key === "Escape" && this.atlas && !this.atlasPanel.hidden) { event.preventDefault(); this.atlas.setOpen(false); return; }
      if (["ArrowRight", "PageDown", " "].includes(event.key)) { event.preventDefault(); this.next(); }
      if (["ArrowLeft", "PageUp"].includes(event.key)) { event.preventDefault(); this.previous(); }
      if (event.key === "Home") this.goTo(0);
      if (event.key === "End") this.goTo(this.data.slides.length - 1);
      if (event.key.toLowerCase() === "f") this.toggleFullscreen();
    });
    this.root.addEventListener("click", (event) => {
      if (this.introActive || this.platform?.mode !== "player") return;
      if (this.dossierOpen || this.freeMode || this.editorOpen || event.target.closest(".country, .country-dossier, .editor-panel")) return;
      if (event.target.closest("button")) return;
      const relativeX = event.clientX - this.root.getBoundingClientRect().left;
      if (relativeX < this.root.clientWidth * .22) this.previous();
      if (relativeX > this.root.clientWidth * .78) this.next();
    });
    let touchStart = null;
    this.root.addEventListener("pointerdown", (event) => { touchStart = event.clientX; });
    this.root.addEventListener("pointerup", (event) => {
      if (touchStart === null || this.platform?.mode !== 'player') return;
      const delta = event.clientX - touchStart;
      touchStart = null;
      if (this.dossierOpen || this.freeMode || this.editorOpen || event.target.closest?.(".country, .country-dossier, .editor-panel")) return;
      if (Math.abs(delta) > 80) delta < 0 ? this.next() : this.previous();
    });
  }

  async toggleAtlas() {
    if (!this.atlas) await this.loadAtlas();
    const open = this.atlasPanel.hidden;
    if (open && !this.freeMode) this.toggleFreeMode();
    if (open && this.data.slides[this.index]?.id === "nato-expansion") {
      this.clearSequence();
      this.applyAtlasYear(this.atlas.year);
    }
    this.atlas.setOpen(open);
  }

  toggleEditor() {
    if (this.editorOpen) this.editor.close();
    else {
      this.atlas?.setOpen(false);
      this.editor.open(this.index);
    }
  }

  async loadAtlas() {
    if (this.atlasLoading) return this.atlasLoading;
    this.atlasLoading = (async () => {
      this.atlasButton.disabled = true;
      this.atlasButton.textContent = "Загрузка…";
      try {
        const embedded = window.__STANDALONE_DATA__;
        const atlasData = embedded ? embedded.atlas : await window.PresentationRuntime.fetchChecked("atlas-data.json");
        const sources = this.sourcesRegistry;
        const atlasErrors = window.PresentationRuntime.validateAtlas(atlasData, sources);
        if (atlasErrors.length) throw new Error(atlasErrors.slice(0, 5).join(" · "));
        this.atlas = new window.AtlasEngine({
          svg: this.svg,
          panel: this.atlasPanel,
          toggle: this.atlasButton,
          data: atlasData,
          sources,
          onOpenCard: (object, registry, trigger, cluster) => this.openAtlasObject(object, registry, trigger, cluster),
          onTimeChange: year => this.applyAtlasYear(year)
        });
        this.atlas.setCamera(this.currentCamera);
      } catch (error) {
        console.error(error);
        this.atlasButton.title = `Атлас не загружен: ${error.message}`;
        throw error;
      } finally {
        this.atlasButton.disabled = false;
        this.atlasButton.textContent = "Атлас";
      }
    })();
    return this.atlasLoading;
  }

  bindMapTooltip() {
    this.svg.addEventListener("pointermove", (event) => {
      if (this.dossierOpen) { this.tooltip.style.display = "none"; return; }
      const country = event.target.closest?.(".country");
      if (!country) { this.tooltip.style.display = "none"; return; }
      this.tooltip.textContent = country.dataset.name || country.dataset.iso;
      this.tooltip.style.display = "block";
      this.tooltip.style.left = `${event.clientX + 14}px`;
      this.tooltip.style.top = `${event.clientY + 14}px`;
    });
    this.svg.addEventListener("pointerleave", () => { this.tooltip.style.display = "none"; });
  }

  toggleFreeMode() {
    this.freeMode = !this.freeMode;
    this.root.classList.toggle("free-mode", this.freeMode);
    const button = this.root.querySelector("#free-mode-button");
    button.setAttribute("aria-pressed", String(this.freeMode));
    button.textContent = this.freeMode ? "Выйти из свободного режима" : "Свободный режим";
    if (this.freeMode) {
      cancelAnimationFrame(this.animationFrame);
      this.tooltip.style.display = "none";
      button.blur();
    } else {
      this.freePan = null;
      this.root.classList.remove("map-dragging");
      const camera = this.data?.slides[this.index]?.camera;
      if (camera) this.animateCamera(camera, false);
    }
  }

  bindFreeMapNavigation() {
    const clampCamera = camera => {
      const width = Math.min(MAP_WIDTH, Math.max(260, camera.width));
      const height = Math.min(MAP_HEIGHT, Math.max(130, camera.height));
      return {
        x: Math.min(MAP_WIDTH - width, Math.max(0, camera.x)),
        y: Math.min(MAP_HEIGHT - height, Math.max(0, camera.y)),
        width,
        height
      };
    };
    const finishPan = event => {
      if (!this.freePan) return;
      this.freePanSuppressClick = this.freePan.moved;
      this.freePan = null;
      this.root.classList.remove("map-dragging");
      try { this.mapStage.releasePointerCapture(event.pointerId); } catch {}
    };
    this.mapStage.addEventListener("pointerdown", event => {
      if (!this.freeMode || this.dossierOpen || event.button !== 0) return;
      if (event.target.closest?.(".atlas-object") || !event.isPrimary) return;
      cancelAnimationFrame(this.animationFrame);
      this.freePanSuppressClick = false;
      this.freePan = {
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
        camera: { ...this.currentCamera },
        moved: false
      };
      // Capture only after a drag so a tap reaches the original country or object.
    });
    this.mapStage.addEventListener("pointermove", event => {
      if (!this.freeMode || !this.freePan || event.pointerId !== this.freePan.pointerId) return;
      const rect = this.mapStage.getBoundingClientRect();
      const dx = event.clientX - this.freePan.clientX;
      const dy = event.clientY - this.freePan.clientY;
      if (!this.freePan.moved) {
        if (Math.hypot(dx,dy)<=5) return;
        this.freePan.moved=true;
        this.mapStage.setPointerCapture(event.pointerId);
        this.root.classList.add("map-dragging");
      }
      const camera = clampCamera({
        x: this.freePan.camera.x - dx * (this.freePan.camera.width / rect.width),
        y: this.freePan.camera.y - dy * (this.freePan.camera.height / rect.height),
        width: this.freePan.camera.width,
        height: this.freePan.camera.height
      });
      this.currentCamera = camera;
      this.svg.setAttribute("viewBox", `${camera.x} ${camera.y} ${camera.width} ${camera.height}`);
      this.atlas?.setCamera(camera);
      this.platform?.scheduleDraw();
      event.preventDefault();
    });
    this.mapStage.addEventListener("pointerup", finishPan);
    this.mapStage.addEventListener("pointercancel", finishPan);
    this.mapStage.addEventListener("wheel", event => {
      if (!this.freeMode || this.dossierOpen) return;
      cancelAnimationFrame(this.animationFrame);
      const rect = this.mapStage.getBoundingClientRect();
      const ratioX = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      const ratioY = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
      const factor = Math.exp(Math.max(-600, Math.min(600, event.deltaY)) * .0012);
      const nextWidth = Math.min(MAP_WIDTH, Math.max(260, this.currentCamera.width * factor));
      const nextHeight = Math.min(MAP_HEIGHT, Math.max(130, this.currentCamera.height * factor));
      const camera = clampCamera({
        x: this.currentCamera.x + (this.currentCamera.width - nextWidth) * ratioX,
        y: this.currentCamera.y + (this.currentCamera.height - nextHeight) * ratioY,
        width: nextWidth,
        height: nextHeight
      });
      this.currentCamera = camera;
      this.svg.setAttribute("viewBox", `${camera.x} ${camera.y} ${camera.width} ${camera.height}`);
      this.atlas?.setCamera(camera);
      this.platform?.scheduleDraw();
      event.preventDefault();
    }, { passive: false });
  }

  bindCountryDossiers() {
    this.mapStage.setAttribute("aria-hidden", "false");
    this.svg.querySelectorAll(".country[data-iso]").forEach(country => {
      const iso = country.dataset.iso;
      if (!this.countryProfiles[iso]) return;
      country.classList.add("is-dossier-available");
      country.setAttribute("tabindex", "0");
      country.setAttribute("role", "button");
      country.setAttribute("aria-label", `Открыть политическое досье: ${country.dataset.name || iso}`);
    });
    this.svg.addEventListener("click", event => {
      const country = event.target.closest?.(".country.is-dossier-available");
      if (!country) return;
      if (this.freePanSuppressClick) {
        this.freePanSuppressClick = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.openDossier(country.dataset.iso, country);
    });
    this.svg.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      const country = event.target.closest?.(".country.is-dossier-available");
      if (!country) return;
      event.preventDefault();
      this.openDossier(country.dataset.iso, country);
    });
    this.dossierClose.addEventListener("click", () => this.closeDossier());
    this.dossier.addEventListener("click", event => {
      if (event.target === this.dossier) this.closeDossier();
    });
  }

  escapeHtml(value = "") {
    return String(value).replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  }

  leaderCard(person, label) {
    if (!person) return "";
    return `<article class="dossier-leader">
      <img src="${this.escapeHtml(person.portrait)}" alt="${this.escapeHtml(person.name)}" loading="lazy" decoding="async">
      <div><small>${this.escapeHtml(label)}</small><h3>${this.escapeHtml(person.name)}</h3><p>${this.escapeHtml(person.role)}</p><span>${this.escapeHtml(person.since)}</span></div>
    </article>`;
  }

  openDossier(iso, trigger) {
    const country = this.countryProfiles[iso];
    if (!country || this.dossierOpen) return;
    const sourceLinks = country.sources.map(source => `<a href="${this.escapeHtml(source.url)}" target="_blank" rel="noreferrer">${this.escapeHtml(source.label)}</a>`).join("");
    const memberships = country.memberships.map(item => `<li>${this.escapeHtml(item)}</li>`).join("");
    const html = `
      <header class="dossier-header">
        <img class="dossier-flag" src="${this.escapeHtml(country.flag)}" alt="Флаг: ${this.escapeHtml(country.officialName)}" loading="lazy" decoding="async">
        <div><span class="dossier-kicker">Политическое досье · ${this.escapeHtml(iso)}</span><h2 id="dossier-title">${this.escapeHtml(country.officialName)}</h2><p>Столица · <strong>${this.escapeHtml(country.capital)}</strong></p></div>
      </header>
      <div class="dossier-leaders">${this.leaderCard(country.headOfState, "Глава государства")}${this.leaderCard(country.headOfGovernment, "Глава правительства")}</div>
      <div class="dossier-grid">
        <section class="dossier-block dossier-party"><h3>Правящая сила</h3><div class="dossier-party__row"><img src="${this.escapeHtml(country.ruling.emblem)}" alt="Эмблема: ${this.escapeHtml(country.ruling.name)}" loading="lazy" decoding="async"><div><strong>${this.escapeHtml(country.ruling.name)}</strong><p>${this.escapeHtml(country.ruling.ideology)}</p></div></div></section>
        <section class="dossier-block"><h3>Политическая система</h3><strong>${this.escapeHtml(country.government.form)}</strong><p>${this.escapeHtml(country.government.system)}</p></section>
        <section class="dossier-block"><h3>Внешняя политика</h3><p>${this.escapeHtml(country.foreignPolicy)}</p></section>
        <section class="dossier-block"><h3>Отношения с Россией</h3><p>${this.escapeHtml(country.russiaRelations)}</p></section>
        <section class="dossier-block dossier-memberships"><h3>Организации и союзы</h3><ul>${memberships}</ul></section>
        <section class="dossier-block dossier-sources"><h3>Источники</h3><div>${sourceLinks}</div><p>Данные актуальны на ${this.escapeHtml(country.asOf)}.</p></section>
      </div>`;
    this.showCard(html, trigger);
  }

  showCard(html, trigger) {
    window.clearTimeout(this.dossierHideTimer);
    this.dossierReturnFocus = trigger || document.activeElement;
    this.dossierContent.innerHTML = html;
    this.dossier.hidden = false;
    this.dossier.setAttribute("aria-hidden", "false");
    this.dossierOpen = true;
    this.root.classList.add("dossier-active");
    this.tooltip.style.display = "none";
    requestAnimationFrame(() => { this.dossier.classList.add("is-open"); this.dossierPanel.focus({ preventScroll: true }); });
  }

  openAtlasObject(object, sourceRegistry, trigger, cluster = null) {
    if (!object || this.dossierOpen) return;
    const sources = [...new Set((cluster || [object]).flatMap(item => item.sourceIds || []))]
      .map(id => sourceRegistry.get(id)).filter(Boolean);
    const sourceLinks = sources.map(source => `<a href="${this.escapeHtml(source.url)}" target="_blank" rel="noreferrer">${this.escapeHtml(source.title)} — ${this.escapeHtml(source.organization)}</a>`).join("");
    const metrics = Object.entries(object.metrics || {}).map(([key, value]) => `<span>${this.escapeHtml(key)} · ${this.escapeHtml(Number.isFinite(value) ? new Intl.NumberFormat("ru-RU").format(value) : value)}</span>`).join("");
    const clusterList = cluster ? `<section class="dossier-block"><h3>Объекты группы</h3><ul>${cluster.map(item => `<li>${this.escapeHtml(item.name)}</li>`).join("")}</ul></section>` : "";
    const related = (object.relatedIds || []).map(id => this.atlas?.data.objects.find(item => item.id === id)).filter(Boolean);
    const relatedList = related.length ? `<section class="dossier-block object-card__related"><h3>Связанные объекты</h3><div>${related.map(item => `<button type="button" data-related-id="${this.escapeHtml(item.id)}">${this.escapeHtml(item.name)}</button>`).join("")}</div></section>` : "";
    const interval = object.interval?.start == null && object.interval?.end == null ? "вне временного фильтра" : `${object.interval?.start ?? "…"}–${object.interval?.end ?? "…"}`;
    const html = `
      <header class="dossier-header"><div><span class="dossier-kicker">Образовательный атлас · ${this.escapeHtml(object.layer)}</span><h2 id="dossier-title">${this.escapeHtml(cluster ? `Группа: ${object.name}` : object.name)}</h2><p>Актуальность · <strong>${this.escapeHtml(object.asOf || "не указана")}</strong></p></div></header>
      <div class="object-card__meta"><span>Период · ${this.escapeHtml(interval)}</span>${metrics || "<span>Числовые показатели не заданы</span>"}</div>
      <div class="dossier-grid">
        <section class="dossier-block"><h3>Описание</h3><p>${this.escapeHtml(object.description)}</p>${object.caveat ? `<p><strong>Оговорка:</strong> ${this.escapeHtml(object.caveat)}</p>` : ""}</section>
        ${clusterList}
        ${relatedList}
        <section class="dossier-block dossier-sources object-card__sources"><h3>Источники</h3><div>${sourceLinks}</div><p>Внешние ссылки требуют подключения к интернету.</p></section>
      </div>`;
    this.showCard(html, trigger);
    this.dossierContent.querySelectorAll("[data-related-id]").forEach(button => button.addEventListener("click", () => {
      const relatedObject = this.atlas.data.objects.find(item => item.id === button.dataset.relatedId);
      if (!relatedObject) return;
      this.dossierOpen = false;
      this.openAtlasObject(relatedObject, sourceRegistry, button);
    }));
  }

  closeDossier() {
    if (!this.dossierOpen) return;
    this.dossierOpen = false;
    this.dossier.classList.remove("is-open");
    this.root.classList.remove("dossier-active");
    this.dossier.setAttribute("aria-hidden", "true");
    this.dossierHideTimer = window.setTimeout(() => { this.dossier.hidden = true; }, 280);
    this.dossierReturnFocus?.focus?.({ preventScroll: true });
  }

  next() { if (!this.dossierOpen && this.index < this.data.slides.length - 1) this.goTo(this.index + 1); }
  previous() { if (!this.dossierOpen && this.index > 0) this.goTo(this.index - 1); }

  goTo(index, immediate = false) {
    if (this.dossierOpen) return;
    if (!this.data?.slides[index]) return;
    this.index = index;
    const slide = this.data.slides[index];
    this.clearSequence();
    this.resetMap();
    this.renderSlide(slide);
    this.applyCountries(slide.countries || {});
    this.renderOverlays(slide);
    this.animateCamera(slide.camera, immediate);
    this.runSequence(slide);
    this.updateChrome(slide);
    if(this.platform?.mode==="player")this.platform.showScene(slide);
  }

  updateChrome(slide) {
    this.currentNumber.textContent = String(this.index + 1).padStart(2, "0");
    this.root.dataset.slide = slide.id;
    this.root.classList.toggle("title-slide", slide.layout === "title");
    this.root.classList.toggle("map-first", slide.layout === "map");
    this.root.classList.toggle("intel-slide", slide.id === "terrorism");
    this.root.classList.toggle("matrix-slide", slide.id === "comparison");
    this.root.classList.toggle("route-slide", slide.id === "arctic");
    this.root.classList.toggle("photo-dense", (slide.photos?.length || 0) > 3);
    [...this.progress.children].forEach((item, index) => item.classList.toggle("active", index === this.index));
    this.root.querySelector("#prev-button").disabled = this.index === 0;
    this.root.querySelector("#next-button").disabled = this.index === this.data.slides.length - 1;
    this.updateLegend(slide);
    document.title = `${String(this.index + 1).padStart(2, "0")} · ${slide.title}`;
  }

  updateLegend(slide) {
    const legend = this.root.querySelector("#legend");
    const tones = new Set();
    Object.entries(slide.countries || {}).forEach(([tone, codes]) => {
      if (codes?.length && ["risk", "economic", "political", "cyber"].includes(tone)) tones.add(tone);
    });
    for (const item of [...(slide.points || []), ...(slide.arcs || []), ...(slide.routes || [])]) {
      if (["risk", "economic", "political", "cyber"].includes(item.tone)) tones.add(item.tone);
    }
    if (slide.questionMarks?.length) tones.add("political");
    legend.querySelectorAll("span").forEach(item => {
      const tone = [...item.querySelector("i").classList].find(name => ["risk", "economic", "political", "cyber"].includes(name));
      item.hidden = !tones.has(tone);
    });
    legend.hidden = tones.size === 0;
  }

  renderSlide(slide) {
    this.slideLayer.replaceChildren();
    const content = document.createElement("article");
    content.className = `slide-content slide-${slide.id} ${slide.layout === "title" ? "title-layout" : ""} ${slide.layout === "map" ? "map-first" : ""} ${slide.layout === "visual" ? "visual-layout" : ""} ${slide.layout === "compact" ? "compact-layout" : ""}`;
    content.append(this.textElement("p", "eyebrow reveal", slide.eyebrow, 80));
    content.append(this.textElement("h1", "slide-title reveal", slide.title, 180));
    if (slide.subtitle) content.append(this.textElement("p", "slide-subtitle reveal", slide.subtitle, 330));

    if (slide.meta) {
      const meta = document.createElement("div");
      meta.className = "title-meta reveal";
      meta.style.animationDelay = "520ms";
      slide.meta.forEach(([label, value]) => {
        meta.append(this.textElement("span", "", label));
        meta.append(this.textElement("strong", "", value));
      });
      content.append(meta);
    }

    if (slide.stat) {
      const stat = document.createElement("div");
      stat.className = "stat-block reveal";
      stat.style.animationDelay = "470ms";
      stat.append(this.textElement("strong", "", slide.stat.value));
      stat.append(this.textElement("span", "", slide.stat.label));
      content.append(stat);
    }

    if (slide.evidence) {
      const list = document.createElement("div");
      list.className = "evidence-list";
      slide.evidence.forEach((item, index) => {
        const row = document.createElement("div");
        row.className = "evidence-item reveal";
        row.style.animationDelay = `${520 + index * 160}ms`;
        row.append(this.textElement("span", `evidence-type ${item.tone}`, item.type));
        row.append(this.textElement("span", "", item.text));
        list.append(row);
      });
      content.append(list);
    }

    if (slide.sources) {
      const sources = this.textElement("p", "source-line reveal", slide.sources);
      sources.style.animationDelay = "880ms";
      content.append(sources);
    }
    this.slideLayer.append(content);

    if (slide.sequence) this.renderTimeline(slide.sequence);
    if (slide.photos) this.renderPhotos(slide.photos);
    if (slide.diagram) this.renderDiagram(slide.diagram);
    if (slide.matrix) this.renderMatrix(slide.matrix);
    if (slide.sourceColumns) this.renderSourceColumns(slide.sourceColumns);
    if (slide.cameraSequence) {
      const status = this.textElement("aside", "route-status reveal", "Маршрут · общий обзор");
      status.id = "route-status";
      status.style.animationDelay = "620ms";
      this.slideLayer.append(status);
    }
  }

  renderPhotos(photos) {
    const rail = document.createElement("aside");
    rail.className = `photo-rail photo-count-${photos.length} reveal`;
    rail.style.animationDelay = "620ms";
    photos.forEach((photo, index) => {
      const figure = document.createElement("figure");
      figure.className = "photo-card";
      figure.style.setProperty("--photo-delay", `${760 + index * 160}ms`);
      const image = document.createElement("img");
      image.src = photo.src;
      image.alt = photo.alt;
      const caption = document.createElement("figcaption");
      caption.append(this.textElement("strong", "", photo.title));
      caption.append(this.textElement("span", "", photo.caption));
      caption.append(this.textElement("small", "", photo.credit));
      figure.append(image, caption);
      rail.append(figure);
    });
    this.slideLayer.append(rail);
  }

  renderDiagram(diagram) {
    const panel = document.createElement("aside");
    panel.className = `diagram-panel ${diagram.variant || ""} reveal`;
    panel.style.animationDelay = "520ms";
    const canvas = document.createElement("div");
    canvas.className = "diagram-canvas";
    const linkLayer = document.createElementNS(SVG_NS, "svg");
    linkLayer.setAttribute("class", "diagram-link-layer");
    linkLayer.setAttribute("aria-hidden", "true");
    const defs = document.createElementNS(SVG_NS, "defs");
    ["default", "risk", "cyber", "political"].forEach(tone => {
      const marker = document.createElementNS(SVG_NS, "marker");
      marker.id = `diagram-arrow-${tone}`;
      marker.setAttribute("viewBox", "0 0 10 10");
      marker.setAttribute("refX", "8"); marker.setAttribute("refY", "5");
      marker.setAttribute("markerWidth", "7"); marker.setAttribute("markerHeight", "7");
      marker.setAttribute("orient", "auto-start-reverse");
      const arrow = document.createElementNS(SVG_NS, "path");
      arrow.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
      arrow.setAttribute("class", `diagram-arrow ${tone}`);
      marker.append(arrow); defs.append(marker);
    });
    linkLayer.append(defs);
    canvas.append(linkLayer);
    const nodes = [];
    diagram.nodes.forEach((item, index) => {
      const node = document.createElement("div");
      node.className = `diagram-node ${item.tone || ""} ${item.kind || ""}`;
      node.style.left = `${item.x}%`;
      node.style.top = `${item.y}%`;
      node.style.animationDelay = `${700 + index * 130}ms`;
      node.append(this.textElement("strong", "", item.label));
      if (item.note) node.append(this.textElement("span", "", item.note));
      canvas.append(node);
      nodes.push(node);
    });
    if (diagram.caption) panel.append(this.textElement("p", "diagram-caption", diagram.caption));
    panel.append(canvas);
    this.slideLayer.append(panel);
    requestAnimationFrame(() => this.drawDiagramLinks(canvas, linkLayer, nodes, diagram.links || []));
  }

  drawDiagramLinks(canvas, layer, nodes, links) {
    const bounds = canvas.getBoundingClientRect();
    layer.setAttribute("viewBox", `0 0 ${bounds.width} ${bounds.height}`);
    links.forEach((link, index) => {
      const a = nodes[link.from].getBoundingClientRect();
      const b = nodes[link.to].getBoundingClientRect();
      const start = { x: a.left + a.width / 2 - bounds.left, y: a.top + a.height / 2 - bounds.top };
      const end = { x: b.left + b.width / 2 - bounds.left, y: b.top + b.height / 2 - bounds.top };
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const length = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / length;
      const uy = dy / length;
      const trimA = Math.min(a.width, a.height) * .46;
      const trimB = Math.min(b.width, b.height) * .58;
      const line = document.createElementNS(SVG_NS, "line");
      line.setAttribute("x1", String(start.x + ux * trimA));
      line.setAttribute("y1", String(start.y + uy * trimA));
      line.setAttribute("x2", String(end.x - ux * trimB));
      line.setAttribute("y2", String(end.y - uy * trimB));
      line.setAttribute("class", `diagram-link-svg ${link.tone || "default"}`);
      line.setAttribute("marker-end", `url(#diagram-arrow-${link.tone || "default"})`);
      line.style.animationDelay = `${950 + index * 110}ms`;
      layer.append(line);
    });
  }

  renderMatrix(items) {
    const panel = document.createElement("aside");
    panel.className = "threat-matrix reveal";
    panel.style.animationDelay = "540ms";
    panel.append(this.textElement("div", "matrix-axis matrix-axis-y", "МАСШТАБ ПОСЛЕДСТВИЙ"));
    panel.append(this.textElement("div", "matrix-axis matrix-axis-x", "ГОРИЗОНТ ВОЗДЕЙСТВИЯ"));
    items.forEach((item, index) => {
      const dot = document.createElement("div");
      dot.className = `matrix-item ${item.tone}`;
      dot.style.left = `${item.x}%`;
      dot.style.bottom = `${item.y}%`;
      dot.style.animationDelay = `${760 + index * 130}ms`;
      const copy = document.createElement("span");
      copy.append(this.textElement("b", "", item.label));
      if (item.detail) copy.append(this.textElement("small", "", item.detail));
      dot.append(this.textElement("i", "", ""), copy);
      panel.append(dot);
    });
    this.slideLayer.append(panel);
  }

  renderSourceColumns(columns) {
    const panel = document.createElement("aside");
    panel.className = "source-columns reveal";
    panel.style.animationDelay = "420ms";
    columns.forEach(column => {
      const section = document.createElement("section");
      section.append(this.textElement("h2", "", column.title));
      const list = document.createElement("ul");
      column.items.forEach(item => list.append(this.textElement("li", "", item)));
      section.append(list);
      panel.append(section);
    });
    this.slideLayer.append(panel);
  }

  renderTimeline(sequence) {
    const panel = document.createElement("aside");
    panel.className = "nato-timeline reveal";
    panel.style.animationDelay = "650ms";
    const year = this.textElement("div", "timeline-year", "1991");
    year.id = "timeline-year";
    const country = this.textElement("div", "timeline-country", "16 государств — исходная конфигурация");
    country.id = "timeline-country";
    panel.append(year, country, this.textElement("div", "timeline-label", "хронология вступления"));
    const waves = document.createElement("div");
    waves.className = "timeline-waves";
    sequence.forEach((wave, index) => {
      const row = document.createElement("div");
      row.className = "timeline-wave";
      row.dataset.wave = String(index);
      row.append(this.textElement("b", "", wave.year), this.textElement("span", "", wave.label));
      waves.append(row);
    });
    panel.append(waves);
    this.slideLayer.append(panel);
  }

  textElement(tag, className, text, delay = 0) {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    if (delay) node.style.animationDelay = `${delay}ms`;
    return node;
  }

  resetMap() {
    this.svg.querySelectorAll(".country").forEach(country => {
      country.classList.remove("is-russia", "tone-risk", "tone-economic", "tone-political", "tone-cyber", "tone-nato", "tone-nato-base");
    });
    this.overlays.replaceChildren();
  }

  applyCountries(groups) {
    const classes = {
      russia: "is-russia", risk: "tone-risk", economic: "tone-economic",
      political: "tone-political", cyber: "tone-cyber", nato: "tone-nato", natoBase: "tone-nato-base"
    };
    Object.entries(groups).forEach(([tone, codes]) => {
      (codes || []).forEach(code => this.svg.querySelector(`#country-${CSS.escape(code)}`)?.classList.add(classes[tone]));
    });
  }

  renderOverlays(slide) {
    const arcTones = [...new Set((slide.arcs || []).map(arc => arc.tone))];
    arcTones.forEach(tone => {
      const marker = document.createElementNS(SVG_NS, "marker");
      marker.id = `map-arrow-${tone}`;
      marker.setAttribute("viewBox", "0 0 10 10");
      marker.setAttribute("refX", "8"); marker.setAttribute("refY", "5");
      marker.setAttribute("markerWidth", "7"); marker.setAttribute("markerHeight", "7");
      marker.setAttribute("orient", "auto-start-reverse");
      const arrow = document.createElementNS(SVG_NS, "path");
      arrow.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
      arrow.setAttribute("class", `map-arrow ${tone}`);
      marker.append(arrow);
      this.overlays.append(marker);
    });
    (slide.arcs || []).forEach(arc => {
      const [x1, y1] = this.toMap(...arc.from);
      const [x2, y2] = this.toMap(...arc.to);
      const curve = Math.max(28, Math.abs(x2 - x1) * .17);
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", `M${x1},${y1} Q${(x1 + x2) / 2},${Math.min(y1, y2) - curve} ${x2},${y2}`);
      path.setAttribute("class", `threat-arc ${arc.tone}`);
      path.setAttribute("marker-end", `url(#map-arrow-${arc.tone})`);
      this.overlays.append(path);
    });
    (slide.routes || []).forEach((route, index) => {
      const points = route.coordinates.map(pair => this.toMap(...pair));
      const path = document.createElementNS(SVG_NS, "path");
      const d = points.map((point, i) => `${i ? "L" : "M"}${point[0]},${point[1]}`).join(" ");
      path.setAttribute("d", d);
      path.setAttribute("class", `maritime-route ${route.tone}`);
      path.style.animationDelay = `${600 + index * 450}ms`;
      this.overlays.append(path);
    });
    (slide.points || []).forEach((point, index) => {
      const [x, y] = this.toMap(point.lon, point.lat);
      const group = document.createElementNS(SVG_NS, "g");
      group.setAttribute("class", `map-point ${point.tone}`);
      group.setAttribute("transform", `translate(${x} ${y})`);
      group.style.opacity = "0";
      group.style.animation = `svg-fade-in .7s ${420 + index * 140}ms var(--ease) forwards`;
      const ring = document.createElementNS(SVG_NS, "circle");
      ring.setAttribute("class", "point-ring"); ring.setAttribute("r", "9");
      const core = document.createElementNS(SVG_NS, "circle");
      core.setAttribute("class", "point-core"); core.setAttribute("r", "4.5");
      const label = document.createElementNS(SVG_NS, "text");
      const labelX = point.labelX ?? 12;
      const labelY = point.labelY ?? -9;
      label.setAttribute("x", String(labelX));
      label.setAttribute("y", String(labelY));
      if (point.anchor) label.setAttribute("text-anchor", point.anchor);
      label.textContent = point.label;
      group.append(ring, core);
      if (point.label && (Math.abs(labelX) > 24 || Math.abs(labelY) > 24)) {
        const leader = document.createElementNS(SVG_NS, "path");
        const endX = labelX + (point.anchor === "end" ? 5 : -5);
        const endY = labelY - 4;
        leader.setAttribute("class", "map-label-leader");
        leader.setAttribute("d", `M0,0 L${endX},${endY}`);
        group.append(leader);
      }
      group.append(label);
      this.overlays.append(group);
    });
    (slide.conflictZones || []).forEach((zone, index) => {
      const [x, y] = this.toMap(zone.lon, zone.lat);
      const group = document.createElementNS(SVG_NS, "g");
      group.setAttribute("class", "conflict-zone");
      group.setAttribute("transform", `translate(${x} ${y})`);
      group.style.setProperty("--zone-delay", `${index * .35}s`);
      const outer = document.createElementNS(SVG_NS, "circle");
      outer.setAttribute("class", "conflict-outer"); outer.setAttribute("r", String(zone.radius || 14));
      const inner = document.createElementNS(SVG_NS, "circle");
      inner.setAttribute("class", "conflict-inner"); inner.setAttribute("r", "4");
      const label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("x", "12"); label.setAttribute("y", "-10"); label.textContent = zone.label;
      group.append(outer, inner);
      if (zone.label) group.append(label);
      this.overlays.append(group);
    });
    (slide.systems || []).forEach((system, index) => {
      const [x, y] = this.toMap(system.lon, system.lat);
      const group = document.createElementNS(SVG_NS, "g");
      group.setAttribute("class", `scenario-system ${system.kind}`);
      group.setAttribute("transform", `translate(${x} ${y})`);
      group.style.animationDelay = `${700 + index * 170}ms`;
      const range = document.createElementNS(SVG_NS, "circle");
      range.setAttribute("class", "scenario-range"); range.setAttribute("r", String(system.radius || 18));
      const symbol = document.createElementNS(SVG_NS, "path");
      symbol.setAttribute("class", "scenario-symbol");
      symbol.setAttribute("d", system.kind === "armor" ? "M-7,-3H5L9,2V6H-8V1Z M-5,-8H4V-3H-5Z" : system.kind === "airdefense" ? "M0,-10L8,7H-8Z M0,-5V8" : "M-8,5L6,-8L9,-5L-5,8Z");
      const label = document.createElementNS(SVG_NS, "text");
      const labelX = system.labelX ?? 12;
      const labelY = system.labelY ?? -8;
      label.setAttribute("x", String(labelX)); label.setAttribute("y", String(labelY));
      if (system.anchor) label.setAttribute("text-anchor", system.anchor);
      label.textContent = system.label;
      group.append(range, symbol);
      if (Math.abs(labelX) > 24 || Math.abs(labelY) > 24) {
        const leader = document.createElementNS(SVG_NS, "path");
        leader.setAttribute("class", "map-label-leader");
        leader.setAttribute("d", `M0,0 L${labelX + (system.anchor === "end" ? 5 : -5)},${labelY - 4}`);
        group.append(leader);
      }
      group.append(label);
      this.overlays.append(group);
    });
    (slide.questionMarks || []).forEach((item, index) => {
      const [x, y] = this.toMap(item.lon, item.lat);
      const group = document.createElementNS(SVG_NS, "g");
      group.setAttribute("class", "regional-question");
      group.setAttribute("transform", `translate(${x} ${y})`);
      group.style.animationDelay = `${520 + index * 180}ms`;
      const halo = document.createElementNS(SVG_NS, "circle");
      halo.setAttribute("r", "18");
      const mark = document.createElementNS(SVG_NS, "text");
      mark.setAttribute("class", "question-symbol"); mark.setAttribute("text-anchor", "middle"); mark.setAttribute("y", "8"); mark.textContent = "?";
      const label = document.createElementNS(SVG_NS, "text");
      const labelX = item.labelX ?? 26;
      const labelY = item.labelY ?? 5;
      label.setAttribute("class", "question-label"); label.setAttribute("x", String(labelX)); label.setAttribute("y", String(labelY));
      if (item.anchor) label.setAttribute("text-anchor", item.anchor);
      label.textContent = item.label;
      group.append(halo, mark);
      if (Math.abs(labelX) > 32 || Math.abs(labelY) > 24) {
        const leader = document.createElementNS(SVG_NS, "path");
        leader.setAttribute("class", "map-label-leader");
        leader.setAttribute("d", `M16,0 L${labelX + (item.anchor === "end" ? 5 : -5)},${labelY - 4}`);
        group.append(leader);
      }
      group.append(label);
      this.overlays.append(group);
    });
    (slide.mapPhotos || []).forEach((photo, index) => this.renderMapPhoto(photo, index));
  }

  renderMapPhoto(photo, index) {
    const [x, y] = this.toMap(photo.lon, photo.lat);
    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("class", "map-photo-card");
    group.setAttribute("transform", `translate(${x} ${y})`);
    group.style.animationDelay = `${680 + index * 260}ms`;
    const frame = document.createElementNS(SVG_NS, "rect");
    frame.setAttribute("x", "-112"); frame.setAttribute("y", "-76"); frame.setAttribute("width", "224"); frame.setAttribute("height", "142"); frame.setAttribute("rx", "3");
    const image = document.createElementNS(SVG_NS, "image");
    image.setAttribute("href", photo.src); image.setAttribute("x", "-106"); image.setAttribute("y", "-70"); image.setAttribute("width", "212"); image.setAttribute("height", "96"); image.setAttribute("preserveAspectRatio", "xMidYMid slice");
    const title = document.createElementNS(SVG_NS, "text");
    title.setAttribute("class", "map-photo-title"); title.setAttribute("x", "-102"); title.setAttribute("y", "43"); title.textContent = photo.title;
    const credit = document.createElementNS(SVG_NS, "text");
    credit.setAttribute("class", "map-photo-credit"); credit.setAttribute("x", "-102"); credit.setAttribute("y", "58"); credit.textContent = photo.credit;
    group.append(frame, image, title, credit);
    this.overlays.append(group);
  }

  toMap(lon, lat) { return [((lon + 180) / 360) * MAP_WIDTH, ((90 - lat) / 180) * MAP_HEIGHT]; }

  animateCamera(target, immediate) {
    cancelAnimationFrame(this.animationFrame);
    const start = { ...this.currentCamera };
    const end = { x: target.x, y: target.y, width: target.width, height: target.height };
    const duration = immediate || this.root.dataset.motion === "off" || this.root.dataset.quality === "Низкое" || matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : (target.duration || 1900);
    const started = performance.now();
    const tick = now => {
      const t = Math.min(1, (now - started) / duration);
      const eased = t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const frame = {};
      for (const key of ["x", "y", "width", "height"]) frame[key] = start[key] + (end[key] - start[key]) * eased;
      this.svg.setAttribute("viewBox", `${frame.x} ${frame.y} ${frame.width} ${frame.height}`);
      this.currentCamera = frame;
      this.atlas?.setCamera(frame);
      if (t < 1) this.animationFrame = requestAnimationFrame(tick);
    };
    this.animationFrame = requestAnimationFrame(tick);
  }

  runSequence(slide) {
    (slide.sequence || []).forEach((wave, index) => {
      const timer = setTimeout(() => {
        wave.countries.forEach(code => this.svg.querySelector(`#country-${CSS.escape(code)}`)?.classList.add("tone-nato"));
        const year = this.slideLayer.querySelector("#timeline-year");
        if (year) year.textContent = wave.year;
        const country = this.slideLayer.querySelector("#timeline-country");
        if (country) country.textContent = `${wave.label} · ${wave.year}`;
        this.slideLayer.querySelectorAll(".timeline-wave.current").forEach(row => row.classList.remove("current"));
        this.slideLayer.querySelector(`[data-wave="${index}"]`)?.classList.add("active");
        this.slideLayer.querySelector(`[data-wave="${index}"]`)?.classList.add("current");
        if (wave.capital) this.addSequenceCapital(wave.capital, index);
      }, wave.at);
      this.sequenceTimers.push(timer);
    });
    (slide.cameraSequence || []).forEach((step, index) => {
      const timer = setTimeout(() => {
        if (!this.freeMode) this.animateCamera(step, false);
        const status = this.slideLayer.querySelector("#route-status");
        if (status) status.textContent = `${String(index + 1).padStart(2, "0")} · ${step.label}`;
      }, step.at);
      this.sequenceTimers.push(timer);
    });
  }

  applyAtlasYear(year) {
    const slide = this.data.slides[this.index];
    if (slide?.id !== "nato-expansion" || !Array.isArray(slide.sequence)) return;
    this.svg.querySelectorAll(".country.tone-nato").forEach(country => country.classList.remove("tone-nato"));
    (slide.countries?.natoBase || []).forEach(code => this.svg.querySelector(`#country-${CSS.escape(code)}`)?.classList.add("tone-nato-base"));
    slide.sequence.filter(wave => Number(wave.year) <= year).forEach(wave => wave.countries.forEach(code => this.svg.querySelector(`#country-${CSS.escape(code)}`)?.classList.add("tone-nato")));
    const yearNode = this.slideLayer.querySelector("#timeline-year");
    if (yearNode) yearNode.textContent = String(year);
  }

  addSequenceCapital(capital, index) {
    this.overlays.querySelectorAll(".capital-marker.is-current").forEach(marker => {
      marker.classList.remove("is-current");
      marker.classList.add("is-previous");
    });
    const [lon, lat, name] = capital;
    const [x, y] = this.toMap(lon, lat);
    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("class", "capital-marker is-current");
    group.setAttribute("transform", `translate(${x} ${y})`);
    group.style.setProperty("--capital-delay", `${index * 40}ms`);
    const core = document.createElementNS(SVG_NS, "circle");
    core.setAttribute("r", "3.4");
    const label = document.createElementNS(SVG_NS, "text");
    label.setAttribute("x", "8"); label.setAttribute("y", "-6"); label.textContent = name;
    group.append(core, label);
    this.overlays.append(group);
  }

  clearSequence() { this.sequenceTimers.forEach(clearTimeout); this.sequenceTimers = []; }

  async toggleFullscreen() {
    if (!document.fullscreenElement) await this.root.requestFullscreen?.();
    else await document.exitFullscreen?.();
  }
}

const presentation = new GeopoliticalPresentation(document.querySelector("#presentation"));
presentation.init().catch(error => {
  console.error(error);
  const loading = document.querySelector("#loading");
  if (window.PresentationRuntime) window.PresentationRuntime.showLoadError(loading, error, () => location.reload());
  else loading.querySelector("b").textContent = "Ошибка загрузки модулей презентации";
});
