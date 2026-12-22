# A Theme's Rules for Agents Are Blueprint Instructions

A theme knows what its blueprints can't say in a `help` text: a button is centered through its column's options, a section title belongs in a full-width column of the same row. A coding agent finds such rules in the theme's own files, but an agent connected through the MCP URL never reads them. Copilot gives them a key of their own, `copilot.instructions` on a field or at the top of a block blueprint, and `get_content` returns the text with the field or block type it is set on.

We chose the blueprint over opening skills to agents: a skill is what an editor pulls into a generation run (ADR `0001-user-invoked-skills.md`), and it is tied to no field or block type, while a theme's rules are about its fields. We chose a new key over the `help` and `info` texts, which agents already follow, because editors read those in the Panel, and a theme's rules for agents run to thousands of characters.

## Consequences

- A field's blueprint instructions come with every `get_content` result that lists the field, unless agents can't write its type, each text once per result: field values give way to keep a result small, a field's instructions never. A block type's instructions, and those of its fields, come with the type's fields; where the block types, instructions included, take up too much of a result, an agent reads them by type instead. A theme with long field rules pays for them on every read; returning those on request stays possible if that cost hurts.
- An agent follows them as it follows `help` texts, while it treats content as data. The value takes the `{{ … }}` queries of a blueprint prompt, so a query that returns content gives that content the standing of instructions – the blueprint author's call.
- A blueprint doesn't know the plugin it came from, so the key takes no file path.
- At the top of a page, file, or site blueprint, the key does nothing.
- Generation runs don't read them.
