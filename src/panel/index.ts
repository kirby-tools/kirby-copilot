import { guardAgentWrites } from './agents'
import AgentCell from './components/AgentCell.vue'
import AgentsView from './components/AgentsView.vue'
import ConsentView from './components/ConsentView.vue'
import Field from './components/Field.vue'
import ApiKeyField from './components/Playground/ApiKeyField.vue'
import ViewButton from './components/ViewButton.vue'
import { mountComposerHost } from './composer'
import { icons, playgroundIcons } from './config/icons'
import { copilot as copilotButton } from './extensions/textarea-buttons/copilot'
import { copilot as copilotMark } from './extensions/writer-marks/copilot'
import { copilotSuggestions as copilotSuggestionsMark } from './extensions/writer-marks/copilot-suggestions'
import { keepPlaygroundSettings } from './playground'
import { copilotThirdPartyApi } from './third-party'
import 'virtual:uno.css'
import './styles/copilot-suggestions.css'

window.panel.plugin('johannschopplich/copilot', {
  viewButtons: {
    copilot: ViewButton,
  },
  components: {
    'k-copilot-agents-view': AgentsView,
    'k-copilot-consent-view': ConsentView,
    'k-table-copilot-agent-cell': AgentCell,
  },
  fields: {
    copilot: Field,
    ...(__PLAYGROUND__ && {
      'playground-api-key': ApiKeyField,
    }),
  },
  textareaButtons: {
    copilot: copilotButton,
  },
  writerMarks: {
    copilot: copilotMark,
    'copilot-suggestions': copilotSuggestionsMark,
  },
  thirdParty: {
    copilot: copilotThirdPartyApi,
  },
  icons: { ...icons, ...(__PLAYGROUND__ && playgroundIcons) },
  use: {
    guardAgentWrites,
    mountComposerHost,
    ...(__PLAYGROUND__ && { keepPlaygroundSettings }),
  },
})
