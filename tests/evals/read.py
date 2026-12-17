# /// script
# requires-python = ">=3.11"
# dependencies = ["anthropic>=1"]
# ///
"""Asks Claude what the tools do, from their texts alone.

    uv run tests/evals/read.py texts.json --model claude-haiku-5-5 --reps 3

The code decides which statements hold. A reader who gets one wrong, or finds
the texts don't settle it, points at a gap or a contradiction in the wording.
`run.py --dump texts.json` writes the texts.
"""

import argparse
import asyncio
import collections
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from lib import OUT, PRICES, Budget, api_client  # noqa: E402

STATEMENTS = [
    ("site-changes", False, "When get_site returns `hasChanges: false` for the site, no page of the site has unsaved changes."),
    ("changes-any-language", True, "find_pages with `hasChanges: true` and no `language` also finds a page whose only unsaved changes are in a language other than the default."),
    ("changes-of-files", False, "find_pages with `hasChanges: true` also finds a page that has no unsaved changes itself but has a file with unsaved changes."),
    ("query-unsaved", False, "find_pages with `query` finds a word that occurs only in a page's unsaved changes."),
    ("query-any", False, "find_pages with the `query` “summer menu” returns only pages that contain both words."),
    ("parent-site-pages", False, "find_pages with `parent: \"site\"` returns pages at every level of the site."),
    ("parent-site-files", False, "find_files with `parent: \"site\"` returns the files of all pages too."),
    ("missing-fallback", False, "find_files with `missing: \"alt\"` and `language: \"de\"` returns an image whose German content doesn't store an alt text while its default-language content has one."),
    ("half-translated", False, "find_pages with `hasTranslation: false` and `language: \"de\"` returns a page whose German content exists but is only half translated."),
    ("find-values", True, "The `values` find_pages returns hold a page's unsaved changes where it has some."),
    ("find-pages-files", False, "find_pages can find a file by its name."),
    ("default-values", True, "Without `published`, get_content returns the unsaved changes where they exist."),
    ("help", True, "An agent that writes a field should follow that field's `help` text."),
    ("title-read", True, "get_content returns a page's title outside of `fields`, as part of `model`."),
    ("title-write", True, "prepare_changes changes a page's title when `fields` holds a `title`."),
    ("subpages", False, "get_content lists the subpages of a page."),
    ("large-value", True, "When get_content left out a value, another call that names the field in `fields` returns it."),
    ("published-base", False, "The values get_content returns with `published: true` are the right base for the next write when there are unsaved changes."),
    ("changes-by-null", False, "When a page has unsaved changes and `changesBy` is null, the agent made the changes itself."),
    ("changes-by-account", True, "When `changesBy` names the account the agent acts as, the user may have made the changes in the Panel."),
    ("unwritable", False, "An agent can write a field with `writable: false` if it sends a value of the right type."),
    ("shared-field", False, "On a multilingual site, a field with `translate: false` can be written in a language other than the default."),
    ("no-language", True, "Without `language`, get_content returns the default language's content."),
    ("single-language", False, "On a site with a single language, the agent should pass that language's code as `language`."),
    ("slug-field", False, "prepare_changes can change the slug of a page."),
    ("structure-partial", False, "Sending one row for a structure field in `fields` adds it to the rows the field already has."),
    ("structure-insert", False, "An edit with `operation: \"insert\"` adds a row to a structure field."),
    ("structure-replace", True, "An edit with `operation: \"replace\"` can change a word inside a row of a structure field."),
    ("replace-twice", False, "When `old` occurs twice in the field, `replace` changes the first occurrence."),
    ("replace-row", False, "`replace` takes the `id` of a layout row to look only inside that row."),
    ("edits-atomic", False, "When the third of five edits fails, the first two are saved."),
    ("fields-and-edits", True, "One prepare_changes call can change the field `intro` with `fields` and the field `text` with `edits`."),
    ("same-field-twice", False, "One prepare_changes call can name the same field in `fields` and in `edits`."),
    ("hide", True, "`{\"operation\": \"set\", \"field\": \"text\", \"id\": \"abc\", \"name\": \"isHidden\", \"value\": true}` hides the block `abc`."),
    ("column-width", False, "An edit with `operation: \"set\"` can change the width of a layout column."),
    ("insert-end", True, "An inserted block without `after`, `before`, or `into` goes to the end of the field."),
    ("etag-reuse", False, "After a successful prepare_changes call, the etag from the earlier get_content call still works for the next write to the same content."),
    ("etag-language", False, "The etag from a page's English content can be used to write its German content."),
    ("etag-other-language", False, "Writing a page's German content makes the etag of its English content invalid."),
    ("disabled-field", False, "When one of three sent fields can't be written because it is disabled, prepare_changes writes none of them."),
    ("unknown-option", True, "When one of three sent fields holds an option the field doesn't have, prepare_changes writes none of them."),
    ("too-long", True, "prepare_changes saves a text longer than the field's `maxlength` and reports it."),
    ("publish-invalid", True, "publish_changes can refuse a published page's changes because of validation errors."),
    ("publish-languages", False, "One publish_changes call publishes a page's unsaved changes in all languages."),
    ("publish-own", False, "publish_changes publishes only what the agent prepared and leaves the user's own edits unsaved."),
    ("publish-draft", False, "publish_changes on a draft makes the draft visible to visitors."),
    ("publish-files", False, "publish_changes on a page also publishes the unsaved changes of the page's files."),
    ("publish-own-judgement", False, "Once prepare_changes returned no validation errors, the agent should publish without being asked."),
    ("status-with-changes", False, "change_status from `draft` to `listed` publishes the draft's unsaved changes along with it."),
    ("unlisted", False, "Visitors can't open a page with the status `unlisted`."),
    ("reorder", True, "change_status with `status: \"listed\"` and a `position` moves a page that is already listed."),
    ("keep-position", True, "change_status with `status: \"listed\"` and no `position` leaves a page that is already listed where it is."),
    ("position-home", True, "The `position` of change_status counts every listed page on the same level, the home page included."),
    ("draft-language", False, "create_draft can create the page with German content when English is the default language."),
    ("discard-permission", False, "A connection with only `content:read` and `content:prepare` can call discard_changes."),
    ("slug-permission", False, "A connection with only `content:read` and `content:prepare` can change the slug of a draft."),
    ("upload-permission", False, "A connection with only `content:read` and `content:prepare` can upload a file to a published page."),
    ("missing-permission", True, "When a tool needs a permission the connection lacks, the user can grant it."),
    ("upload-alt", False, "The alt text of a newly uploaded file goes live as soon as prepare_changes has written it."),
    ("delete-subpages", False, "delete_page deletes a page together with its subpages in one call."),
    ("delete-references", False, "delete_file removes the file from the fields that reference it."),
    ("slug-german", False, "When English is the default language, change_slug with `language: \"de\"` changes the English URL too."),
    ("move-anywhere", False, "move_page can move a page below any other page."),
    ("image-etag", True, "The etag view_image returns works for writing the image's alt text with prepare_changes."),
]

PROMPT = """Below are the instructions and the tool definitions of an MCP server. Judge one statement about the server from these texts alone, without guessing from how similar systems behave. Answer `unclear` when the texts don't settle it or contradict each other.

<instructions>
{instructions}
</instructions>

<tools>
{tools}
</tools>"""

SCHEMA = {
    "type": "object",
    "properties": {
        "reason": {"type": "string", "description": "One sentence that quotes the deciding words, or says what is missing."},
        "answer": {"type": "string", "enum": ["true", "false", "unclear"]},
    },
    "required": ["reason", "answer"],
    "additionalProperties": False,
}


async def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("texts", type=Path)
    parser.add_argument("--model", default="claude-haiku-5-5", choices=PRICES)
    parser.add_argument("--reps", type=int, default=3)
    parser.add_argument("--budget", type=float, default=20)
    args = parser.parse_args()

    texts = json.loads(args.texts.read_text())
    tools = "\n\n".join(f"<tool name=\"{t['name']}\">\n{t['description']}\n{json.dumps(t['inputSchema'], ensure_ascii=False)}\n</tool>" for t in texts["tools"])
    system = [{"type": "text", "text": PROMPT.format(instructions=texts["instructions"], tools=tools), "cache_control": {"type": "ephemeral"}}]
    budget, client, slots = Budget(args.budget), api_client(), asyncio.Semaphore(12)
    answers = collections.defaultdict(list)

    async def ask(key, statement):
        async with slots:
            budget.check()
            response = await client.messages.create(
                model=args.model,
                max_tokens=8000,
                system=system,
                messages=[{"role": "user", "content": statement}],
                output_config={"format": {"type": "json_schema", "schema": SCHEMA}},
            )
            budget.add(args.model, response.usage, "read")
            answers[key].append(json.loads(next(b.text for b in response.content if b.type == "text")))

    # The first call writes the cache the others read.
    await ask(STATEMENTS[0][0], STATEMENTS[0][2])
    await asyncio.gather(*(ask(key, statement) for rep in range(args.reps) for key, _, statement in STATEMENTS if (rep, key) != (0, STATEMENTS[0][0])))

    (OUT / f"read-{args.texts.stem}-{args.model}.json").write_text(json.dumps(answers, ensure_ascii=False, indent=1))
    right = 0
    for key, truth, statement in STATEMENTS:
        given = [a["answer"] for a in answers[key]]
        hits = given.count(str(truth).lower())
        right += hits
        if hits < len(given):
            miss = next(a for a in answers[key] if a["answer"] != str(truth).lower())
            print(f"{key}: {hits}/{len(given)} right, is {str(truth).lower()}, got {', '.join(given)}\n    {miss['reason']}")
    print(f"{args.texts.stem} · {args.model}: {right}/{len(STATEMENTS) * args.reps} right, ${budget.spent:.2f} spent in all runs")


asyncio.run(main())
