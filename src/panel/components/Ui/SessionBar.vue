<script setup lang="ts">
import type { PropType } from 'vue'
import type { SessionBarLabels } from '../../types'
import { computed } from 'vue'

const props = defineProps({
  labels: {
    type: Object as PropType<SessionBarLabels>,
    required: true,
  },
  /** Prompt of the run in progress, else of the result on screen. */
  prompt: String,
  /** Result on screen, `-1` for what the sink held before the session. */
  index: {
    type: Number,
    default: -1,
  },
  count: {
    type: Number,
    default: 0,
  },
  isRunning: Boolean,
})

const emit = defineEmits<{
  (event: 'step', offset: -1 | 1): void
  (event: 'retry'): void
  (event: 'stop'): void
  (event: 'done'): void
}>()

const position = computed(() =>
  props.index < 0 ? props.labels.original : `${props.index + 1} / ${props.count}`,
)
</script>

<template>
  <div
    class="kai-flex kai-items-center kai-gap-[var(--spacing-2)] kai-border-0 kai-border-b kai-border-[var(--color-border)] kai-border-solid kai-px-[var(--spacing-2)] kai-py-1.5 kai-text-[length:var(--text-sm)]"
  >
    <k-icon
      :type="isRunning ? 'loader' : 'sparkling'"
      class="kai-shrink-0 kai-text-[color:var(--color-orange-600)]"
    />
    <span
      class="kai-min-w-0 kai-flex-1 kai-truncate kai-text-[color:var(--color-text-dimmed)]"
      :title="prompt"
      >{{ prompt }}</span
    >

    <k-button
      v-if="isRunning"
      icon="cancel"
      size="xs"
      theme="notice"
      variant="filled"
      :text="labels.stop"
      @click="emit('stop')"
    />
    <template v-else>
      <k-button-group layout="collapsed" class="kai-shrink-0">
        <k-button
          icon="angle-left"
          size="xs"
          variant="filled"
          :title="labels.previous"
          :disabled="index < 0"
          @click="emit('step', -1)"
        />
        <k-button
          element="span"
          size="xs"
          variant="filled"
          :text="position"
          class="kai-[--button-padding:var(--spacing-3)] kai-pointer-events-none kai-text-[length:var(--text-xs)]"
        />
        <k-button
          icon="angle-right"
          size="xs"
          variant="filled"
          :title="labels.next"
          :disabled="index >= count - 1"
          @click="emit('step', 1)"
        />
      </k-button-group>

      <k-button-group class="kai-shrink-0">
        <k-button
          icon="refresh"
          size="xs"
          :title="labels.retry"
          :disabled="index < 0"
          @click="emit('retry')"
        />
        <k-button
          icon="check"
          size="xs"
          variant="filled"
          :text="labels.done"
          @click="emit('done')"
        />
      </k-button-group>
    </template>
  </div>
</template>
