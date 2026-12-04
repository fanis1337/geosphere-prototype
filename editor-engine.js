"use strict";

(function () {
  class EditorEngine {
    constructor(presentation, panel) {
      this.presentation = presentation;
      this.panel = panel;
      this.originalSlides = structuredClone(presentation.data.slides);
      this.select = panel.querySelector("#editor-slide-select");
      this.fields = [...panel.querySelectorAll("[data-slide-field]")];
      this.status = panel.querySelector("#editor-status");
      this.restoreSavedEdits();
      this.buildSlideList();
      this.bind();
    }

    buildSlideList() {
      this.select.replaceChildren();
      this.presentation.data.slides.forEach((slide, index) => {
        const option = document.createElement("option");
        option.value = String(index);
        option.textContent = `${String(index + 1).padStart(2, "0")} · ${slide.title}`;
        this.select.append(option);
      });
      this.select.value = String(this.presentation.index);
      this.loadForm();
    }

    bind() {
      this.select.addEventListener("change", () => {
        const index = Number(this.select.value);
        this.presentation.closeDossier();
        this.presentation.goTo(index, true);
        this.loadForm();
      });
      this.panel.querySelector("#editor-apply").addEventListener("click", () => this.apply());
      this.panel.querySelector("#editor-reset").addEventListener("click", () => this.resetCurrent());
      this.panel.querySelector("#editor-export").addEventListener("click", () => this.exportSlides());
      this.panel.querySelector("#editor-close").addEventListener("click", () => this.close());
    }

    open(index = this.presentation.index) {
      this.select.value = String(index);
      this.presentation.goTo(index, true);
      this.loadForm();
      this.panel.hidden = false;
      this.presentation.root.classList.add("editor-active");
      this.presentation.editorOpen = true;
      this.presentation.root.querySelector("#editor-button")?.setAttribute("aria-expanded", "true");
      requestAnimationFrame(() => {
        this.panel.classList.add("is-open");
        this.select.focus({ preventScroll: true });
      });
    }

    close() {
      if (!this.presentation.editorOpen) return;
      this.panel.classList.remove("is-open");
      this.presentation.root.classList.remove("editor-active");
      this.presentation.editorOpen = false;
      this.presentation.root.querySelector("#editor-button")?.setAttribute("aria-expanded", "false");
      window.setTimeout(() => { this.panel.hidden = true; }, 220);
      this.presentation.root.querySelector("#editor-button")?.focus({ preventScroll: true });
    }

    loadForm() {
      const slide = this.presentation.data.slides[Number(this.select.value) || 0];
      if (!slide) return;
      this.fields.forEach(field => { field.value = slide[field.dataset.slideField] || ""; });
      this.status.textContent = "Изменения применяются только к этой локальной копии";
    }

    apply() {
      const index = Number(this.select.value);
      const slide = this.presentation.data.slides[index];
      const title = this.panel.querySelector('[data-slide-field="title"]').value.trim();
      if (!title) {
        this.status.textContent = "Заголовок не может быть пустым";
        return;
      }
      this.fields.forEach(field => {
        const key = field.dataset.slideField;
        const value = field.value.trim();
        if (value) slide[key] = value;
        else if (["subtitle", "sources"].includes(key)) delete slide[key];
      });
      this.saveEdits();
      this.presentation.goTo(index, true);
      this.buildSlideList();
      this.select.value = String(index);
      this.status.textContent = "Слайд обновлён и сохранён в браузере";
    }

    resetCurrent() {
      const index = Number(this.select.value);
      this.presentation.data.slides[index] = structuredClone(this.originalSlides[index]);
      this.saveEdits();
      this.presentation.goTo(index, true);
      this.buildSlideList();
      this.select.value = String(index);
      this.loadForm();
      this.status.textContent = "Слайд восстановлен из исходной версии";
    }

    saveEdits() {
      const edits = this.presentation.data.slides.map((slide, index) => {
        const original = this.originalSlides[index];
        const values = {};
        ["eyebrow", "title", "subtitle", "sources"].forEach(key => {
          if ((slide[key] || "") !== (original[key] || "")) values[key] = slide[key] || "";
        });
        return Object.keys(values).length ? { id: slide.id, values } : null;
      }).filter(Boolean);
      localStorage.setItem("atlas-slide-edits", JSON.stringify(edits));
    }

    restoreSavedEdits() {
      try {
        const edits = JSON.parse(localStorage.getItem("atlas-slide-edits") || "[]");
        edits.forEach(edit => {
          const slide = this.presentation.data.slides.find(item => item.id === edit.id);
          if (slide && edit.values) Object.assign(slide, edit.values);
        });
      } catch {
        localStorage.removeItem("atlas-slide-edits");
      }
    }

    exportSlides() {
      const blob = new Blob([`${JSON.stringify(this.presentation.data, null, 2)}\n`], { type: "application/json;charset=utf-8" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "slides-edited.json";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      this.status.textContent = "Файл slides-edited.json подготовлен";
    }
  }

  window.EditorEngine = EditorEngine;
})();
