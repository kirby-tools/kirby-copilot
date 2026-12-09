<script setup lang="ts">
import { usePanel } from 'kirbyuse'
import { nextTick, ref, shallowRef, watch } from 'vue'
import { activeSession, closeComposer, composerRequest, useComposerState } from '../composables'
import Composer from './Composer.vue'

const panel = usePanel()
const { selectedFieldNames } = useComposerState()

const hostElement = shallowRef<HTMLElement>(document.body)
const requestKey = ref(0)

watch(
  composerRequest,
  (request) => {
    if (!request) return

    requestKey.value++
    // A drawer is a modal `<dialog>` that makes everything outside it inert,
    // so a composer opened from one lives inside it.
    const drawers = document.querySelectorAll<HTMLElement>(
      'dialog.k-overlay[data-type="drawer"][open]',
    )
    hostElement.value = drawers[drawers.length - 1] ?? document.body
  },
  { flush: 'sync' },
)

watch([() => panel.view.path, () => panel.language.code], () => close())
watch([() => panel.drawer.isOpen, () => panel.drawer.id], async () => {
  await nextTick()
  // Kirby closes the drawer's `<dialog>` and keeps it in the document.
  if (hostElement.value !== document.body && !hostElement.value.matches('[open]')) close()
})

// Marks the field selection on the page while the composer is open for it.
watch(
  [composerRequest, selectedFieldNames, () => activeSession.value?.isRunning.value],
  ([request, fieldNames, isRunning]) => {
    for (const element of document.querySelectorAll<HTMLElement>('[data-copilot-selected]')) {
      delete element.dataset.copilotSelected
      delete element.dataset.copilot
    }

    if (!request?.fields) return

    for (const name of fieldNames) {
      const element = document.querySelector<HTMLElement>(
        `.k-panel-main .k-field-name-${CSS.escape(name)}`,
      )
      if (!element) continue

      element.dataset.copilotSelected = ''
      if (isRunning) element.dataset.copilot = 'generating'
    }
  },
  { deep: true, flush: 'post' },
)

function close() {
  if (!composerRequest.value) return

  activeSession.value?.end()
  closeComposer()
}
</script>

<template>
  <Teleport :to="hostElement">
    <Composer v-if="composerRequest" :key="requestKey" :request="composerRequest" />
  </Teleport>
</template>

<style>
.k-field[data-copilot-selected] {
  position: relative;
}

/* An outline would round its corners by its offset on top of the radius. */
.k-field[data-copilot-selected]:not([data-copilot='generating'])::after {
  content: '';
  position: absolute;
  inset: calc(-1 * var(--spacing-2));
  border: 1px dashed var(--color-purple-500);
  border-radius: var(--rounded-lg);
  pointer-events: none;
}

/* The ring takes the place of the dashed line. */
.k-field[data-copilot-selected][data-copilot='generating'] {
  --copilot-ring-offset: calc(var(--spacing-2) + 1px);
  --copilot-ring-rounded: calc(var(--rounded-lg) + 1px);
}
</style>
