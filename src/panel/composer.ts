import type { Plugin } from 'vue'
import { createVNode, render } from 'vue'
import ComposerHost from './components/ComposerHost.vue'

/**
 * Mounts the composer's host next to the Panel, within the Panel's app
 * context so that Kirby's components resolve.
 */
export const mountComposerHost: Plugin = (app) => {
  // Plugins install while the Panel is still being created, before `window.panel` is set.
  queueMicrotask(() => {
    const element = document.createElement('div')
    document.body.append(element)

    const vnode = createVNode(ComposerHost)
    vnode.appContext = app._context
    render(vnode, element)
  })
}
