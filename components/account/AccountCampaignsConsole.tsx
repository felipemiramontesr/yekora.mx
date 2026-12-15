'use client';

/**
 * The e-mail campaigns console (FC 088, `{area}campanas/`): the health of the sending domain
 * (SPF, DKIM and DMARC), the form of a bilingual draft with the estimate of its audience, and the
 * campaigns, newest first and by cursor, with how far each one has gone. With `campaigns:read`
 * everything is read; only `campaigns:write` shows the form and the actions, and the API refuses
 * the rest anyway. A campaign is never erased: it is cancelled.
 *
 * @module
 */
import { useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import type { Campaign } from '@/lib/account/campaignTypes';
import { type CampaignFailure, listCampaigns } from '@/lib/api/campaignsClient';
import { fill } from '@/lib/catalog/format';
import { type NoticeState, NoticeSlot } from '../ui/ActionNotice';
import { CursorPager, useCursorStack } from '../ui/CursorPager';
import { when } from './AccountOrders';
import { CampaignActions } from './campaigns/CampaignActions';
import { CampaignDraftForm } from './campaigns/CampaignDraftForm';
import { DeliverabilityCard } from './campaigns/DeliverabilityCard';
import { type CampaignWords, failureText } from './campaigns/campaignsShared';
import { ListState, useListPage } from './consoleParts';
import { DataTable, useServerSearch } from '../ui/DataTable';

/** Props of {@link AccountCampaignsConsole}. */
interface AccountCampaignsConsoleProps {
  /** `account.campaigns` texts. */
  texts: Messages['account']['campaigns'];
  /** `account.crm.segments`: the name of each segment of the audience. */
  segments: Messages['account']['crm']['segments'];
  /** `account.cursorPager` texts. */
  pager: Messages['account']['cursorPager'];
  /** The word that introduces an example. */
  exampleLabel: string;
  locale: Locale;
  /** Whether the account may create, launch and cancel campaigns. */
  canWrite: boolean;
}

/**
 * The campaigns console.
 *
 * @param texts - `account.campaigns` texts.
 * @param segments - The names of the segments.
 * @param pager - The words of the pager.
 * @param exampleLabel - The word that introduces an example.
 * @param locale - The language of the page.
 * @param canWrite - Whether the account may write.
 */
export function AccountCampaignsConsole({
  texts,
  segments,
  pager,
  exampleLabel,
  locale,
  canWrite,
}: Readonly<AccountCampaignsConsoleProps>) {
  const words: CampaignWords = { texts, segments, pager, exampleLabel, locale };
  const { list: columns } = texts;
  const stack = useCursorStack();
  const [note, setNote] = useState<NoticeState>(null);
  const { search, query } = useServerSearch(columns.search, stack.reset);
  const list = useListPage<Campaign, CampaignFailure>(
    (cursor) => listCampaigns({ q: query, lang: locale, cursor }),
    stack,
    {
      describe: (reason) => failureText(texts, reason),
      invalidCursor: texts.errors.unknown,
    },
    query
  );
  const done = (text: string) => {
    setNote({ tone: 'success', text });
    list.reload();
  };

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h2 className="text-2xl font-semibold">{texts.title}</h2>
        <p className="text-petroleo/80">{texts.intro}</p>
      </header>
      <DeliverabilityCard words={words} />
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
      />
      {canWrite && (
        <CampaignDraftForm
          words={words}
          onSaved={(name) => done(fill(texts.form.saved, { name }))}
        />
      )}
      <ListState
        loading={columns.loading}
        error={list.error}
        page={list.page}
      />
      {list.page && (
        <DataTable
          stackBelow="lg"
          caption={columns.caption}
          search={search}
          busy={list.busy}
          empty={<p>{columns.empty}</p>}
          columns={[
            columns.name,
            columns.status,
            columns.audience,
            columns.progress,
            columns.createdAt,
            ...(canWrite ? [columns.actions] : []),
          ]}
          rows={list.page.items.map((campaign) => ({
            key: campaign.id,
            cells: [
              campaign.name,
              texts.statuses[campaign.status],
              campaign.recipientCount,
              `${campaign.sentCount} / ${campaign.skippedOptOutCount} / ${campaign.failedCount}`,
              when(campaign.createdAt, locale),
              ...(canWrite
                ? [
                    <CampaignActions
                      key="actions"
                      words={words}
                      campaign={campaign}
                      onDone={(saved, action) =>
                        done(
                          fill(
                            action === 'launch'
                              ? columns.launched
                              : columns.cancelled,
                            {
                              name: saved.name,
                              count: saved.recipientCount,
                            }
                          )
                        )
                      }
                    />,
                  ]
                : []),
            ],
          }))}
        />
      )}
      <CursorPager
        texts={pager}
        stack={stack}
        nextCursor={list.page?.nextCursor ?? null}
        truncated={list.page?.truncated === true}
      />
    </section>
  );
}
