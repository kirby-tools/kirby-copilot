// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import ApiKeyField from '../../../src/panel/components/Playground/ApiKeyField.vue'

const content = ref<Record<string, unknown>>({})

vi.mock('kirbyuse', async (importOriginal) => ({
  ...(await importOriginal<typeof import('kirbyuse')>()),
  useContent: () => ({ currentContent: content }),
}))

beforeEach(() => {
  sessionStorage.clear()
  content.value = { modelprovider: 'google' }
})

it('keeps the API key of one provider out of the field of another', async () => {
  const wrapper = mount(ApiKeyField, {
    global: {
      stubs: {
        'k-field': { template: '<div><slot /></div>' },
        'k-input': {
          props: ['value'],
          emits: ['input'],
          template: '<input :value="value" @input.stop="$emit(\'input\', $event.target.value)" />',
        },
      },
    },
  })
  const input = () => wrapper.get('input')

  await input().setValue('google-key')
  content.value = { modelprovider: 'anthropic' }
  await nextTick()
  expect(input().element.value).toBe('')

  await input().setValue('anthropic-key')
  content.value = { modelprovider: 'google' }
  await nextTick()
  expect(input().element.value).toBe('google-key')
})
