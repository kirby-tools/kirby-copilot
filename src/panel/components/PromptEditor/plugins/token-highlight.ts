import { Plugin } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { findPromptTokens } from '../../../utils/prompt-tokens'

export function tokenHighlightPlugin({
  skills,
}: {
  skills: {
    has: (id: string) => boolean
  }
}) {
  return new Plugin({
    props: {
      decorations(state) {
        const decorations: Decoration[] = []

        state.doc.descendants((node, pos) => {
          if (!node.isText || !node.text) return

          for (const { from, to, className } of findPromptTokens(node.text, skills)) {
            decorations.push(Decoration.inline(pos + from, pos + to, { class: className }))
          }
        })

        return DecorationSet.create(state.doc, decorations)
      },
    },
  })
}
