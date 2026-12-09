<script setup lang="ts">
import type { ComposerRequest } from '../composables'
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

watch(
  [composerRequest, selectedFieldNames, () => activeSession.value?.isRunning.value],
  ([request, fieldNames, isRunning], [previousRequest]) => {
    for (const element of document.querySelectorAll<HTMLElement>('[data-copilot-sink]')) {
      delete element.dataset.copilotSink
    }

    if (!request) return

    const sinkElements = findSinkElements(request, fieldNames)
    for (const element of sinkElements) {
      element.dataset.copilotSink = isRunning ? 'generating' : ''
    }

    // The composer opens over the bottom of the page.
    if (request !== previousRequest) sinkElements[0]?.scrollIntoView({ block: 'nearest' })
  },
  { deep: true, flush: 'post' },
)

function findSinkElements(request: ComposerRequest, fieldNames: string[]) {
  if (request.activeField) return [request.activeField.element]

  const sinkFieldNames = request.fields
    ? fieldNames
    : request.sinkFieldName
      ? [request.sinkFieldName]
      : []

  return sinkFieldNames.flatMap((name) => {
    const elements = document.querySelectorAll<HTMLElement>(
      `.k-panel-main .k-field-name-${CSS.escape(name)}`,
    )
    // A field inside another field, like one of a block, can share the name.
    return [...elements].find((element) => !element.parentElement?.closest('.k-field')) ?? []
  })
}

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
@property --copilot-angle {
  syntax: '<angle>';
  initial-value: 0deg;
  inherits: false;
}

[data-copilot-sink] {
  --copilot-sink-offset: var(--spacing-2);
  --copilot-sink-rounded: var(--rounded-lg);
  position: relative;
}

/* Clear of the header of the view and of the composer. */
[data-copilot-sink] {
  scroll-margin-block: var(--spacing-24) var(--copilot-composer-clearance);
}

/* A block has its neighbors right next to it, so its line stays inside. */
.k-block-container[data-copilot-sink] {
  --copilot-sink-offset: -1px;
  --copilot-sink-rounded: calc(var(--rounded) - 1px);
}

/* An outline adds its offset to the corner radius. */
[data-copilot-sink]::before {
  content: '';
  position: absolute;
  inset: calc(-1 * var(--copilot-sink-offset));
  border: 1px dashed var(--color-purple-500);
  border-radius: var(--copilot-sink-rounded);
  pointer-events: none;
}

/* A run turns the dashed line into a ring. */
[data-copilot-sink='generating']::before {
  inset: calc(-1 * var(--copilot-sink-offset) - 1px);
  border: 0;
  border-radius: calc(var(--copilot-sink-rounded) + 1px);
  padding: 2px;
  background: conic-gradient(
    from var(--copilot-angle),
    var(--color-purple-500),
    var(--color-blue-500),
    transparent 30%,
    transparent 70%,
    var(--color-blue-500),
    var(--color-purple-500)
  );
  mask:
    linear-gradient(#fff, #fff) content-box,
    linear-gradient(#fff, #fff);
  mask-composite: exclude;
  -webkit-mask-composite: xor;
  animation: k-copilot-rotate 2s linear infinite;
}

@keyframes k-copilot-rotate {
  to {
    --copilot-angle: 360deg;
  }
}
</style>
