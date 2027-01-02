<script lang="ts">
import { after as _after, before as _before, help as _help, label as _label } from 'kirbyuse/props'
import { computed } from 'vue'
import { getPlaygroundProvider, toApiKeyStorageKey } from '../../playground'

const propsDefinition = {
  ..._label,
  ..._before,
  ..._after,
  ..._help,
  value: String,
}

export default {
  inheritAttrs: false,
}
</script>

<script setup lang="ts">
defineProps(propsDefinition)
// Kirby attaches an undeclared listener to the root element, where the native
// `input` event bubbling up from the field would reach the form as its value.
defineEmits<{ (event: 'input', value: unknown): void }>()

const storageKey = computed(() => toApiKeyStorageKey(getPlaygroundProvider()))

const apiKey = computed({
  get() {
    return sessionStorage.getItem(storageKey.value) || ''
  },
  set(value) {
    if (value) {
      sessionStorage.setItem(storageKey.value, value)
    } else {
      sessionStorage.removeItem(storageKey.value)
    }
  },
})
</script>

<template>
  <k-field input="apiKey" :label="label" :help="help" required>
    <k-input
      id="apiKey"
      :key="storageKey"
      :value="apiKey"
      type="password"
      icon="lock"
      :before="before"
      :after="after"
      @input="apiKey = $event"
    />
  </k-field>
</template>
