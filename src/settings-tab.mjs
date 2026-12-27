import { PluginSettingTab } from 'obsidian';
import { renderSettingsForm } from './settings-form.mjs';

export class StudyAiAssistantSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    renderSettingsForm(this.plugin, this.containerEl);
  }
}
