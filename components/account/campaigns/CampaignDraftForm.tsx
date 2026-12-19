'use client';

/**
 * The bilingual draft of a campaign (FC 088 T1.1): its internal name, the subject and the message
 * in Spanish and in English, an optional button that only leads inside https://yekora.mx/, and the
 * audience (a CRM tag, a segment, both or neither), with an estimate of how many opted-in
 * customers it reaches now. Every text field is guided (FC 050). Saving only stores a draft; it is
 * launched from the list, with its own confirmation.
 *
 * @module
 */
import { Save, Users } from 'lucide-react';
import { type SubmitEvent, useEffect, useId, useState } from 'react';
import {
  type CampaignCreate,
  type CampaignTarget,
  campaignCreateSchema,
} from '@/lib/account/campaignTypes';
import type { CrmTag } from '@/lib/account/crmTypes';
import { createCampaign, previewAudience } from '@/lib/api/campaignsClient';
import { listCrmTags } from '@/lib/api/crmClient';
import { fill } from '@/lib/catalog/format';
import { Field } from '../../ui/Field';
import { CrmTagPicker } from '../crm/CrmTagPicker';
import { WriteNotice } from '../consoleParts';
import { FIELD } from '../usersShared';
import { CampaignSegmentPicker } from './CampaignSegmentPicker';
import {
  type CampaignWords,
  failureText,
  useCampaignWrite,
} from './campaignsShared';
import { Button } from '../../ui/Button';

/** The text fields of a draft, in the order they are shown, each with its limit. */
const TEXT_FIELDS = [
  ['name', 80, 'input'],
  ['subjectEs', 140, 'input'],
  ['bodyEs', 4000, 'textarea'],
  ['subjectEn', 140, 'input'],
  ['bodyEn', 4000, 'textarea'],
  ['ctaUrl', 512, 'input'],
  ['ctaLabelEs', 60, 'input'],
  ['ctaLabelEn', 60, 'input'],
] as const;

/** One text field of a draft. */
type TextName = (typeof TEXT_FIELDS)[number][0];

/** The draft as it is typed: every text, the tag's id (empty for none) and the segment. */
type Draft = Record<TextName, string> & {
  tagId: string;
  segment: NonNullable<CampaignTarget['targetSegment']> | '';
};

/** An empty draft. */
const EMPTY: Draft = {
  name: '',
  subjectEs: '',
  bodyEs: '',
  subjectEn: '',
  bodyEn: '',
  ctaUrl: '',
  ctaLabelEs: '',
  ctaLabelEn: '',
  tagId: '',
  segment: '',
};

/** The audience of a draft as the API reads it. */
function targetOf(draft: Draft): CampaignTarget {
  return {
    targetTagId: draft.tagId === '' ? null : Number(draft.tagId),
    targetSegment: draft.segment === '' ? null : draft.segment,
  };
}

/**
 * The draft as the API takes it, checked by the same schema the API uses, or null while it is
 * incomplete. An empty optional text is left out.
 */
function requestOf(draft: Draft): CampaignCreate | null {
  const texts = Object.fromEntries(
    TEXT_FIELDS.map(([name]) => [name, draft[name].trim()]).filter(
      ([, value]) => value !== ''
    )
  );
  const parsed = campaignCreateSchema.safeParse({
    ...texts,
    ...targetOf(draft),
  });
  return parsed.success ? parsed.data : null;
}

/** The label, the hint and the example of each text field. */
function fieldTexts(form: CampaignWords['texts']['form'], name: TextName) {
  return {
    label: form[`${name}Label`],
    description: form[`${name}Description`],
    example: form[`${name}Example`],
  };
}

/** The active tags of the CRM, for the audience; none when they cannot be read. */
function useActiveTags(): readonly CrmTag[] {
  const [tags, setTags] = useState<readonly CrmTag[]>([]);
  useEffect(() => {
    let live = true;
    void listCrmTags({ activeOnly: true, limit: 100 }).then((result) => {
      if (live && result.ok) setTags(result.data.items);
    });
    return () => {
      live = false;
    };
  }, []);
  return tags;
}

/**
 * The estimate of the audience: how many opted-in customers the chosen tag and segment reach now.
 * It only reads, so it needs no confirmation. It says who counts before anyone asks, because a
 * zero reads as a fault when it only means that nobody accepted promotional mail (FC 113 B6).
 */
function AudienceEstimate({
  words,
  target,
}: Readonly<{ words: CampaignWords; target: CampaignTarget }>) {
  const { form } = words.texts;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-petroleo/80">{form.audienceExplained}</p>
      <Button
        icon={Users}
        type="button"
        disabled={busy}
        aria-busy={busy}
        onClick={() => {
          setBusy(true);
          void previewAudience(target).then((result) => {
            setBusy(false);
            setNote(
              result.ok
                ? fill(form.audienceResult, {
                    count: result.data.eligibleCount,
                  })
                : failureText(words.texts, result.reason)
            );
          });
        }}
        variant="link"
        className="self-start"
      >
        {busy ? words.texts.list.working : form.previewAudience}
      </Button>
      <output aria-live="polite" className="block">
        {note}
      </output>
    </div>
  );
}

/**
 * The form of a new draft.
 *
 * @param words - The texts and the language of the page.
 * @param onSaved - Tells the console a draft was saved, by its name.
 */
export function CampaignDraftForm({
  words,
  onSaved,
}: Readonly<{ words: CampaignWords; onSaved: (name: string) => void }>) {
  const { form, list } = words.texts;
  const write = useCampaignWrite(words.texts);
  const base = useId();
  const tags = useActiveTags();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const request = requestOf(draft);
  const change = (patch: Partial<Draft>) => {
    write.edited();
    setDraft({ ...draft, ...patch });
  };

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request === null) return;
    const saved = await write.send((key) => createCampaign(request, key));
    if (saved === null) return;
    setDraft(EMPTY);
    onSaved(saved.name);
  }

  return (
    <form
      noValidate
      aria-label={form.title}
      onSubmit={(event) => void submit(event)}
      className="flex max-w-2xl flex-col gap-4"
    >
      <h3 className="text-lg font-semibold">{form.title}</h3>
      <WriteNotice
        write={write}
        working={fill(form.savingNotice, { name: draft.name.trim() })}
        dismissLabel={words.texts.dismiss}
      />
      {TEXT_FIELDS.map(([name, limit, kind]) => (
        <Field
          key={name}
          id={`${base}-${name}`}
          {...fieldTexts(form, name)}
          exampleLabel={words.exampleLabel}
        >
          {(control) =>
            kind === 'textarea' ? (
              <textarea
                {...control}
                rows={6}
                value={draft[name]}
                maxLength={limit}
                onChange={(event) => change({ [name]: event.target.value })}
                className={FIELD}
              />
            ) : (
              <input
                {...control}
                value={draft[name]}
                maxLength={limit}
                inputMode={name === 'ctaUrl' ? 'url' : undefined}
                autoCapitalize={name === 'ctaUrl' ? 'none' : undefined}
                onChange={(event) => change({ [name]: event.target.value })}
                className={FIELD}
              />
            )
          }
        </Field>
      ))}
      <CrmTagPicker
        label={form.tagLabel}
        none={form.allTags}
        tags={tags}
        value={draft.tagId}
        valueOf={(tag) => String(tag.id)}
        onChange={(tagId) => change({ tagId })}
      />
      <CampaignSegmentPicker
        label={form.segmentLabel}
        none={form.allSegments}
        names={words.segments}
        value={draft.segment}
        onChange={(segment) => change({ segment })}
      />
      <AudienceEstimate words={words} target={targetOf(draft)} />
      <Button
        icon={Save}
        type="submit"
        disabled={request === null || write.busy}
        aria-busy={write.busy}
        variant="primary"
        className="self-start"
      >
        {write.busy ? list.working : form.saveDraft}
      </Button>
    </form>
  );
}
