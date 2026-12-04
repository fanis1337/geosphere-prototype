"use strict";

(function () {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const MAP_WIDTH = 2000;
  const MAP_HEIGHT = 1000;
  const toMap = ([lon, lat]) => [((lon + 180) / 360) * MAP_WIDTH, ((90 - lat) / 180) * MAP_HEIGHT];

  class AtlasEngine {
    constructor({ svg, panel, toggle, data, sources, onOpenCard, onTimeChange }) {
      this.svg = svg;
      this.panel = panel;
      this.toggle = toggle;
      this.data = data;
      this.sources = new Map((sources?.sources || []).map(source => [source.id, source]));
      this.onOpenCard = onOpenCard;
      this.onTimeChange = onTimeChange;
      this.camera = { x: 0, y: 0, width: MAP_WIDTH, height: MAP_HEIGHT };
      this.visibleLayers = new Set(data.layers.filter(layer => layer.defaultVisible).map(layer => layer.id));
      this.query = "";
      this.year = data.timeline?.value || new Date().getFullYear();
      this.renderTask = 0;
      this.playTimer = 0;
      this.group = document.createElementNS(SVG_NS, "g");
      this.group.id = "atlas-overlays";
      this.group.classList.add("atlas-overlays");
      this.svg.append(this.group);
      this.buildPanel();
      this.scheduleRender();
    }

    buildPanel() {
      const layerList = this.panel.querySelector("#atlas-layer-list");
      layerList.replaceChildren();
      this.data.layers.forEach(layer => {
        const label = document.createElement("label");
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = this.visibleLayers.has(layer.id);
        input.addEventListener("change", () => {
          input.checked ? this.visibleLayers.add(layer.id) : this.visibleLayers.delete(layer.id);
          this.scheduleRender();
        });
        const swatch = document.createElement("i");
        swatch.style.setProperty("--layer-color", layer.color);
        label.append(input, swatch, document.createTextNode(layer.name));
        layerList.append(label);
      });
      const search = this.panel.querySelector("#atlas-search");
      search.addEventListener("input", () => { this.query = search.value.trim().toLocaleLowerCase("ru"); this.scheduleRender(); });
      const range = this.panel.querySelector("#atlas-time");
      range.min = String(this.data.timeline?.min || 1949);
      range.max = String(this.data.timeline?.max || 2026);
      range.value = String(this.year);
      range.addEventListener("input", () => this.setYear(Number(range.value)));
      this.panel.querySelector("#atlas-time-play").addEventListener("click", () => this.togglePlayback());
      this.updateYearLabel();
    }

    setOpen(open) {
      this.panel.hidden = !open;
      this.panel.classList.toggle("is-open", open);
      this.toggle.setAttribute("aria-expanded", String(open));
      this.group.classList.toggle("is-visible", open);
      if (!open) this.stopPlayback();
      this.scheduleRender();
    }

    setCamera(camera) {
      this.camera = { ...camera };
      this.scheduleRender();
    }

    setYear(year, notify = true) {
      this.year = Math.max(Number(this.data.timeline?.min || 1949), Math.min(Number(this.data.timeline?.max || 2026), year));
      this.panel.querySelector("#atlas-time").value = String(this.year);
      this.updateYearLabel();
      this.scheduleRender();
      if (notify) this.onTimeChange?.(this.year);
    }

    updateYearLabel() { this.panel.querySelector("#atlas-time-value").textContent = String(this.year); }

    togglePlayback() {
      if (this.playTimer) return this.stopPlayback();
      const button = this.panel.querySelector("#atlas-time-play");
      button.textContent = "Пауза";
      if (this.year >= Number(this.data.timeline.max)) this.setYear(Number(this.data.timeline.min));
      this.playTimer = window.setInterval(() => {
        if (this.year >= Number(this.data.timeline.max)) return this.stopPlayback();
        this.setYear(this.year + 1);
      }, matchMedia("(prefers-reduced-motion: reduce)").matches ? 700 : 280);
    }

    stopPlayback() {
      window.clearInterval(this.playTimer);
      this.playTimer = 0;
      this.panel.querySelector("#atlas-time-play").textContent = "Пуск";
    }

    scheduleRender() {
      if (this.renderTask) return;
      const run = () => { this.renderTask = 0; this.render(); };
      this.renderTask = "requestIdleCallback" in window ? requestIdleCallback(run, { timeout: 120 }) : requestAnimationFrame(run);
    }

    isVisible(object) {
      if (!this.visibleLayers.has(object.layer)) return false;
      if (this.query && !`${object.name} ${object.description}`.toLocaleLowerCase("ru").includes(this.query)) return false;
      const start = object.interval?.start;
      const end = object.interval?.end;
      return (start == null || this.year >= start) && (end == null || this.year <= end);
    }

    render() {
      this.group.replaceChildren();
      if (this.panel.hidden) return;
      const objects = this.data.objects.filter(object => this.isVisible(object));
      const points = objects.filter(object => object.geometry.type === "Point");
      objects.filter(object => object.geometry.type !== "Point").forEach(object => this.renderGeometry(object));
      if (this.camera.width > 900) this.renderClustered(points);
      else points.forEach(object => this.renderPoint(object));
      this.panel.querySelector("#atlas-result-count").textContent = `${objects.length} объектов`;
    }

    renderClustered(points) {
      const cells = new Map();
      const cellSize = Math.max(34, this.camera.width / 14);
      points.forEach(object => {
        const [x, y] = toMap(object.geometry.coordinates);
        const key = `${object.layer}:${Math.floor(x / cellSize)}:${Math.floor(y / cellSize)}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(object);
      });
      cells.forEach(items => items.length === 1 ? this.renderPoint(items[0]) : this.renderCluster(items));
    }

    renderCluster(items) {
      const positions = items.map(item => toMap(item.geometry.coordinates));
      const x = positions.reduce((sum, item) => sum + item[0], 0) / positions.length;
      const y = positions.reduce((sum, item) => sum + item[1], 0) / positions.length;
      const group = this.createGroup(items[0], x, y, "atlas-cluster");
      const circle = document.createElementNS(SVG_NS, "circle");
      circle.setAttribute("r", String(8 + Math.min(7, items.length)));
      const text = document.createElementNS(SVG_NS, "text");
      text.textContent = String(items.length);
      group.setAttribute("aria-label", `${items.length} объектов: ${items.slice(0, 3).map(item => item.name).join(", ")}`);
      group.append(circle, text);
      group.addEventListener("click", event => { event.stopPropagation(); this.onOpenCard?.(items[0], this.sources, group, items); });
      this.group.append(group);
    }

    renderPoint(object) {
      const [x, y] = toMap(object.geometry.coordinates);
      const group = this.createGroup(object, x, y, "atlas-point");
      const circle = document.createElementNS(SVG_NS, "circle");
      circle.setAttribute("r", object.layer === "population" ? String(Math.min(12, 4 + Math.sqrt(Number(object.metrics?.population2020 || 0)) / 900)) : "6");
      const label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("x", "9");
      label.setAttribute("y", "-7");
      label.textContent = object.name;
      group.append(circle, label);
      group.addEventListener("click", event => { event.stopPropagation(); this.onOpenCard?.(object, this.sources, group); });
      this.group.append(group);
    }

    createGroup(object, x, y, className) {
      const group = document.createElementNS(SVG_NS, "g");
      group.setAttribute("class", `atlas-object ${className} atlas-${object.layer}`);
      group.setAttribute("transform", `translate(${x} ${y})`);
      group.setAttribute("tabindex", "0");
      group.setAttribute("role", "button");
      group.setAttribute("aria-label", object.name);
      group.addEventListener("keydown", event => { if (event.key === "Enter") group.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      return group;
    }

    renderGeometry(object) {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("class", `atlas-object atlas-shape atlas-${object.layer}`);
      path.setAttribute("d", this.geometryPath(object.geometry));
      path.setAttribute("tabindex", "0");
      path.setAttribute("role", "button");
      path.setAttribute("aria-label", object.name);
      path.addEventListener("click", event => { event.stopPropagation(); this.onOpenCard?.(object, this.sources, path); });
      path.addEventListener("keydown", event => { if (event.key === "Enter") path.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      this.group.append(path);
    }

    geometryPath(geometry) {
      const line = coordinates => coordinates.map((coordinate, index) => `${index ? "L" : "M"}${toMap(coordinate).join(" ")}`).join(" ");
      if (geometry.type === "LineString") return line(geometry.coordinates);
      if (geometry.type === "MultiLineString") return geometry.coordinates.map(line).join(" ");
      if (geometry.type === "Polygon") return geometry.coordinates.map(ring => `${line(ring)} Z`).join(" ");
      if (geometry.type === "MultiPolygon") return geometry.coordinates.flatMap(poly => poly.map(ring => `${line(ring)} Z`)).join(" ");
      return "";
    }
  }

  window.AtlasEngine = AtlasEngine;
})();
