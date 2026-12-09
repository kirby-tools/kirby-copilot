# Follow-Ups Revise a Result in One Docked Composer

An editor who is not happy with a result wants to say what to change, not start over. A follow-up does that: it revises the result on screen and replaces it in the sink, and the model gets the session's earlier prompts and results as conversation history. There is no chat: the content is the transcript, a session shows no answers of its own, and no session is stored.

A session starts with a generation run and keeps every result, so the editor can step back to any of them, down to what the sink held before. It ends when the editor is done, publishes or discards the unsaved changes, or leaves the view or its content language. A field the editor changes by hand leaves the session, so stepping back never overwrites handwork.

Every follow-up, and a first prompt outside the Copilot field, is written in one composer docked at the bottom of the Panel. Opened for a first prompt, it is a modal over a lightly dimmed page; with the first run it hands the page back and stays where it is. The composer replaces the prompt dialog built on Kirby's `k-dialog`, which can only be modal, while a follow-up needs the result readable and the page usable next to the input.

For a run from the view button, the field selection stays open to change between follow-ups. A run's response format holds only the selected fields, so a follow-up cannot touch a field the editor deselected.

## Considered Options

- **A follow-up bar after the Kirby dialog.** Two surfaces for one act, and the bar's plain input lacks the prompt templates, files, and skills of the first prompt.
- **A dialog that stays open and stages the result** until the editor inserts it. It is a chat in small and costs every simple run one more click, and blocks and layouts cannot render in a preview. Unsaved changes already are the review gate.
- **Controls in place at the field.** A run from the view button spans several fields, so it needs one place for them anyway.
- **A composer that is never modal.** While the first prompt is written the page stays clickable, and every click into a field or a tab becomes a state to handle.
- **A chat.** The conversation with a site belongs to agents; a follow-up only revises a result.

## Consequences

- The history costs little for text; for blocks and layouts it holds whole results, and the model writes the whole result again with every follow-up.
- A prompt a blueprint locks with `editable: false` takes a retry and the steps back, but no follow-up.
- The composer is the plugin's own element, so focus, Escape, and stacking are its to handle. A drawer is a modal `<dialog>` that makes everything outside it inert, so a composer opened from a drawer lives inside it.
- On a phone the on-screen keyboard can cover an element fixed to the bottom, so the composer has to follow the visual viewport.
