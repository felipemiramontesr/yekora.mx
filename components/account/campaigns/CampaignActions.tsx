'use client';

/**
 * Launching a draft and cancelling a campaign (FC 088 T1.2, T1.4), each in two steps in the row
 * itself: the first click only asks, naming the campaign; the second sends. A draft can be
 * launched or cancelled, a campaign in sending only cancelled, and a completed or cancelled one
 * has nothing left to do. While the request is out its button is busy (`aria-busy="true"`) and
 * a notice names the campaign (FC 100 F2).
 *
 * @module
 */
import { Ban, Check, Rocket, X } from 'lucide-react';
import { useState } from 'react';
import type { Campaign } from '@/lib/account/campaignTypes';
import { actOnCampaign } from '@/lib/api/campaignsClient';
import { fill } from '@/lib/catalog/format';
import { WriteNotice } from '../consoleParts';
import { type CampaignWords, useCampaignWrite } from './campaignsShared';
import { Button } from '../../ui/Button';

/** What can be done to a campaign. */
type Action = 'launch' | 'cancel';

/** The actions a campaign still allows, by its status. */
function actionsOf(status: Campaign['status']): readonly Action[] {
  if (status === 'DRAFT') return ['launch', 'cancel'];
  if (status === 'QUEUED') return ['cancel'];
  return [];
}

/**
 * The actions of one row.
 *
 * @param words - The texts and the language of the page.
 * @param campaign - The campaign of the row.
 * @param onDone - Receives the campaign after the action.
 */
export function CampaignActions({
  words,
  campaign,
  onDone,
}: Readonly<{
  words: CampaignWords;
  campaign: Campaign;
  onDone: (campaign: Campaign, action: Action) => void;
}>) {
  const { list } = words.texts;
  const write = useCampaignWrite(words.texts);
  const [asking, setAsking] = useState<Action | null>(null);
  const actions = actionsOf(campaign.status);
  if (actions.length === 0) return null;

  const confirm = (action: Action) =>
    void write
      .send((key) => actOnCampaign(campaign.id, action, key))
      .then((saved) => {
        // Without an answer the question stays open: «Sí» again repeats it with the same key.
        if (saved === null) return;
        setAsking(null);
        onDone(saved, action);
      });

  const error = (
    <WriteNotice
      write={write}
      working={fill(list.actingNotice, { name: campaign.name })}
      dismissLabel={words.texts.dismiss}
    />
  );

  if (asking !== null) {
    const question =
      asking === 'launch' ? list.launchConfirm : list.cancelConfirm;
    const yes =
      asking === 'launch' ? list.launchConfirmYes : list.cancelConfirmYes;
    return (
      <div className="flex flex-col gap-2">
        <p>{fill(question, { name: campaign.name })}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            icon={Check}
            type="button"
            disabled={write.busy}
            aria-busy={write.busy}
            onClick={() => confirm(asking)}
            variant="primary"
            className="self-start"
          >
            {write.busy ? list.working : yes}
          </Button>
          <Button
            icon={X}
            type="button"
            disabled={write.busy}
            onClick={() => {
              write.edited();
              setAsking(null);
            }}
            variant="link"
            className="self-start"
          >
            {list.keep}
          </Button>
        </div>
        {error}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-2">
        {actions.map((action) => (
          <Button
            icon={action === 'launch' ? Rocket : Ban}
            key={action}
            type="button"
            onClick={() => setAsking(action)}
            variant="link"
            className="self-start"
          >
            {action === 'launch' ? list.launch : list.cancel}
          </Button>
        ))}
      </div>
      {error}
    </div>
  );
}
