import { Modal } from 'obsidian';
import { renderAdvancedSettingsForm } from './settings-form.mjs';

export class StudyAiAssistantAdvancedSettingsModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
  }

  render() {
    renderAdvancedSettingsForm(this.plugin, this.contentEl, { rerender: () => this.render() });
  }

  onOpen() {
    if (this.modalEl && this.modalEl.classList) this.modalEl.classList.add('saia-settings-modal', 'saia-advanced-modal');
    if (this.titleEl && typeof this.titleEl.setText === 'function') this.titleEl.setText('高级设置');
    this.render();
  }

  onClose() {
    this.contentEl.empty();
    this.contentEl.classList.remove('saia-settings-form', 'saia-advanced-form');
    if (this.plugin && this.plugin.advancedSettingsModal === this) this.plugin.advancedSettingsModal = null;
    const settingsModal = this.plugin && this.plugin.settingsModal;
    if (settingsModal && typeof settingsModal.render === 'function') settingsModal.render();
  }
}
