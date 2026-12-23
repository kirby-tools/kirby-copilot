# A Blueprint Keeps a Field or Block Type from Copilot

A theme with dozens of block types and shared design fields outgrows what Copilot can send: Gemini and Claude refuse the response format of a generation run over its layout field. The theme knows which of its fields hold content and which hold design, and Copilot takes that from the blueprint. `copilot: false` on a field or at the top of a block blueprint keeps it from generation runs and from agents; `copilot.generate: false` or `copilot.agents: false` keeps it from one of the two.

We chose the blueprint over a config option or a hook that lets a theme rewrite what Copilot sends about its fields. A theme ships its blueprints, so a site that installs the theme configures nothing. And Copilot describes a field in two places: the Panel builds the response format of a generation run from the form's fields, and `FieldDigest` describes the fields to agents in PHP (ADR `0004-no-page-factory.md`). A hook on what one of them sends misses the other.

`generate` and `agents` are separate because generation runs and agents meet different limits. A provider refuses a response format that is too large, while an agent reads the fields in a tool result and, in a theme author's test, set design fields well: section backgrounds, heading sizes, icons. A theme keeps its design fields from generation runs and leaves them to agents.

## Consequences

- A theme leaves a field or block type out; it can't rewrite how Copilot sends one. Shortening an option list or changing a format hint stays Copilot's work, done for every site at once; a theme's rules for agents are blueprint instructions (ADR `0006-blueprint-instructions.md`).
- A block type without a blueprint in the theme, such as Kirby's `code`, takes the key where a field's `fieldsets` lists it (`extends: blocks/code`), or the site leaves it out with the `excludedBlocks` option, from generation runs and agents alike.
- A run started on the field itself, from its toolbar button or a Copilot field that names it, still generates into it, and so do inline suggestions.
- The key is no access control. Inside a block, a structure row, an object, or a layout's settings, an agent still reads the stored value of a field kept from it. A stored block of a type kept out stays: agents read and edit it, and a generation run from the view button reads it.
