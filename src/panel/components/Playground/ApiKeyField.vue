<script lang="ts">
import { after as _after, before as _before, help as _help, label as _label } from 'kirbyuse/props'
import { computed } from 'vue'
import { STORAGE_KEY_PREFIX } from '../../constants'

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

const STORAGE_KEY = `${STORAGE_KEY_PREFIX}apiKey`

const apiKey = computed({
  get() {
    return sessionStorage.getItem(STORAGE_KEY) || ''
  },
  set(value) {
    if (value) {
      sessionStorage.setItem(STORAGE_KEY, value)
    } else {
      sessionStorage.removeItem(STORAGE_KEY)
    }
  },
})
</script>

<template>
  <k-field input="apiKey" :label="label" :help="help" required>
    <k-input
      id="apiKey"
      :value="apiKey"
      type="password"
      icon="lock"
      :before="before"
      :after="after"
      @input="apiKey = $event"
    />
  </k-field>
</template>
