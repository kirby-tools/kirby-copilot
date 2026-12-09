import type {
  CopilotFieldLabels,
  InsertOption,
  PromptDialogLabels,
  SessionBarLabels,
  Translate,
} from '../types'

export function createFieldLabels(t: Translate): CopilotFieldLabels {
  return {
    generate: t('johannschopplich.copilot.generate'),
    stop: t('johannschopplich.copilot.stop'),
    undo: t('johannschopplich.copilot.undo'),
    placeholder: t('johannschopplich.copilot.prompt.placeholder'),
    reset: t('johannschopplich.copilot.prompt.reset'),
    selectFiles: t('johannschopplich.copilot.files.select'),
  }
}

export function createPromptDialogLabels(t: Translate): PromptDialogLabels {
  return {
    preview: t('johannschopplich.copilot.preview'),
    selectFiles: t('johannschopplich.copilot.files.select'),
    insert: t('johannschopplich.copilot.fieldPicker.insert'),
    search: t('johannschopplich.copilot.fieldPicker.search'),
    selectPages: t('johannschopplich.copilot.pages.select'),
    notFound: t('johannschopplich.copilot.fieldPicker.notFound'),
    templates: t('johannschopplich.copilot.templates'),
    saveTemplate: t('johannschopplich.copilot.template.saveAs'),
    editTemplates: t('johannschopplich.copilot.template.edit'),
    noTemplates: t('johannschopplich.copilot.template.empty'),
    history: t('johannschopplich.copilot.history'),
    fields: t('johannschopplich.copilot.fields'),
    generate: t('johannschopplich.copilot.generate'),
  }
}

export function createSessionBarLabels(t: Translate): SessionBarLabels {
  return {
    original: t('johannschopplich.copilot.session.original'),
    previous: t('johannschopplich.copilot.session.previous'),
    next: t('johannschopplich.copilot.session.next'),
    retry: t('johannschopplich.copilot.session.retry'),
    stop: t('johannschopplich.copilot.stop'),
    done: t('johannschopplich.copilot.session.done'),
    revise: t('johannschopplich.copilot.session.revise'),
    followUp: t('johannschopplich.copilot.session.followUp'),
  }
}

export function createInsertOptions(t: Translate): InsertOption[] {
  return [
    { value: 'replace', text: t('johannschopplich.copilot.replace') },
    { value: 'append', text: t('johannschopplich.copilot.append') },
  ]
}
