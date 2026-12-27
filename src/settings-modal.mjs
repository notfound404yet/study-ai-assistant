import { Modal } from 'obsidian';
import { renderSettingsForm } from './settings-form.mjs';

export class StudyAiAssistantSettingsModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
  }

  render() {
    renderSettingsForm(this.plugin, this.contentEl, { rerender: () => this.render() });
  }

  onOpen() {
    if (this.modalEl && this.modalEl.classList) this.modalEl.classList.add('saia-settings-modal');
    if (this.titleEl && typeof this.titleEl.setText === 'function') this.titleEl.setText('AI 助手设置');
    this.render();
  }

  onClose() {
    this.contentEl.empty();
    this.contentEl.classList.remove('saia-settings-form');
    if (this.plugin && this.plugin.settingsModal === this) this.plugin.settingsModal = null;
  }
}
