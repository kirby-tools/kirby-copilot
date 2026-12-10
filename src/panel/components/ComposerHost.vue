<script setup lang="ts">
import type { ComposerRequest } from '../composables'
import { usePanel } from 'kirbyuse'
import { nextTick, ref, shallowRef, watch } from 'vue'
import { closeComposer, composerRequest, composerSession } from '../composables'
import Composer from './Composer.vue'

const panel = usePanel()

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

watch([() => panel.view.path, () => panel.language.code], () => closeComposer())
watch([() => panel.drawer.isOpen, () => panel.drawer.id], async () => {
  await nextTick()
  // Kirby closes the drawer's `<dialog>` and keeps it in the document.
  if (hostElement.value !== document.body && !hostElement.value.matches('[open]')) closeComposer()
})

watch(
  [
    composerRequest,
    () => composerRequest.value?.fieldSelection?.names.value,
    () => composerSession.value?.isRunning.value,
  ],
  ([request, , isRunning], [previousRequest]) => {
    for (const element of document.querySelectorAll<HTMLElement>('[data-copilot-sink]')) {
      delete element.dataset.copilotSink
    }

    if (!request) return

    const sinkElements = findSinkElements(request)
    for (const element of sinkElements) {
      element.dataset.copilotSink = isRunning ? 'generating' : ''
    }

    // The composer opens over the bottom of the page.
    if (request !== previousRequest) sinkElements[0]?.scrollIntoView({ block: 'nearest' })
  },
  { deep: true, flush: 'post' },
)

function findSinkElements(request: ComposerRequest) {
  if (request.activeField) return [request.activeField.element]

  const sinkFieldNames =
    request.fieldSelection?.names.value ?? (request.sinkFieldName ? [request.sinkFieldName] : [])

  return sinkFieldNames.flatMap((name) => {
    const elements = document.querySelectorAll<HTMLElement>(
      `.k-panel-main .k-field-name-${CSS.escape(name)}`,
    )
    // A field inside another field, like one of a block, can share the name.
    return [...elements].find((element) => !element.parentElement?.closest('.k-field')) ?? []
  })
}
</script>

<template>
  <Teleport :to="hostElement">
    <Composer v-if="composerRequest" :key="requestKey" :request="composerRequest" />
  </Teleport>
</template>

<style>
/* Clear of the header of the view and of the composer. */
[data-copilot-sink] {
  scroll-margin-block: var(--spacing-24) var(--copilot-composer-clearance);
}

/*
 * The mark sits on the box of a field, which follows its header: one input,
 * the two of a date with a time, the options of a radio field, the table of a
 * structure. A block is its own box.
 */
.k-block-container[data-copilot-sink],
.k-field[data-copilot-sink]
  > :is(:first-child, .k-field-header + *):not(.k-field-header, k-validator),
.k-field[data-copilot-sink] > k-validator:is(:first-child, .k-field-header + *) > :first-child {
  border-radius: var(--rounded);
  outline: 2px solid var(--color-orange-500);
  animation: var(--copilot-sink-animation, none);
}

/* The rows of a layout field are square where they start; only their toolbar is rounded. */
.k-layout-field[data-copilot-sink] > k-validator > :first-child:has(.k-layout) {
  border-start-start-radius: 0;
  border-end-start-radius: 0;
}

/* Above the blocks next to it and without its dashed line, like the block Kirby selects. */
.k-block-container[data-copilot-sink] {
  z-index: 2;
  border-bottom-color: transparent;
}

[data-copilot-sink='generating'] {
  --copilot-sink-animation: k-copilot-pulse 1.1s ease-in-out infinite alternate;
}

@keyframes k-copilot-pulse {
  from {
    outline-color: color-mix(in srgb, var(--color-orange-500) 20%, transparent);
  }
}
</style>
