/**
 * FC 100 T2.3 · the static anti-drift audit of the notices. Every mutating component of the store
 * says the result of its actions through {@link ActionNotice} (directly, or through `NoticeSlot`,
 * `WriteNotice`, `FormNotice` or `NoteLine`, which render it). What is left outside it in those
 * files is pinned here, one by one, with its reason: the state of a read (loading, a list that
 * could not be read), a hint before anything is sent, or data to copy. A new `<output>` or
 * `role="alert"` in any of them fails this suite until it is moved into the notice or justified.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The wrappers that render an {@link ActionNotice}, and where each one lives. */
const WRAPPERS = {
  NoticeSlot: 'components/ui/ActionNotice.tsx',
  WriteNotice: 'components/account/consoleParts.tsx',
  FormNotice: 'components/account/AccountForms.tsx',
  NoteLine: 'components/account/invoiceShared.tsx',
} as const;

/** What a file may still show outside the notice: how many of each, and why. */
interface Pinned {
  output: number;
  alert: number;
  why?: string;
}

const NONE: Pinned = { output: 0, alert: 0 };
/** One «loading…» of a read. */
const LOADING: Pinned = { output: 1, alert: 0, why: 'loading of a read' };
/** One «loading…» and one «could not read, retry». */
const READ: Pinned = {
  output: 1,
  alert: 1,
  why: 'loading and failure of a read',
};

/** One «no matches» of a list of cards searched on the server (FC 105 F2): a read. */
const SEARCHED: Pinned = {
  output: 1,
  alert: 0,
  why: 'a search of a list that found nothing',
};

/** The 31+ mutating components of FC 100 (F0, F1 and F2), each with what it keeps outside. */
const MUTATING: Record<string, Pinned> = {
  // F0
  'components/account/AccountUsersConsole.tsx': LOADING,
  'components/account/AccountRolesPanel.tsx': NONE,
  // F1: money, orders, fulfilment and operation
  'components/account/AccountFiscalProfile.tsx': LOADING,
  'components/account/AccountInventoryConsole.tsx': {
    output: 1,
    alert: 0,
    why: 'the live preview of a movement before it is sent',
  },
  'components/account/AccountInvoicesConsole.tsx': {
    output: 2,
    alert: 1,
    why: 'loading and failure of a read, and a search that found nothing',
  },
  'components/account/AccountLocationsConsole.tsx': READ,
  // FC 148: the read of the family, its failure and the units that are about to enter.
  'components/account/BatchReceiveForm.tsx': {
    output: 2,
    alert: 1,
    why: 'loading and failure of a read, and the live total before it is sent',
  },
  'components/account/StockTransfersPanel.tsx': {
    output: 1,
    alert: 1,
    why: 'a search of products that found nothing, and its failure',
  },
  'components/account/AccountMaintenancePanel.tsx': READ,
  'components/account/AccountOperationsConsole.tsx': {
    output: 3,
    alert: 3,
    why: 'two reads with their failures, the degraded health of the gateway, and the ticket to copy',
  },
  'components/account/AccountPosConsole.tsx': {
    output: 3,
    alert: 1,
    why: 'the maintenance window of the counter, and the reads of the stores and of the shift',
  },
  'components/account/PosSale.tsx': {
    output: 1,
    alert: 0,
    why: 'the warning before mixing final sales on the terminal (FC 126)',
  },
  'components/account/AccountPricingConsole.tsx': SEARCHED,
  'components/account/OrderCancelAction.tsx': NONE,
  'components/account/OrderFulfillment.tsx': NONE,
  'components/account/OrderInvoiceRequest.tsx': NONE,
  'components/account/OrderReturnRequest.tsx': NONE,
  'components/account/OrderReviewResolution.tsx': NONE,
  'components/account/CounterReturn.tsx': NONE,
  'components/account/PosReceipt.tsx': NONE,
  'components/account/ReturnsConsole.tsx': {
    output: 3,
    alert: 0,
    why: 'the read of the queue, its failure, and a search that found nothing',
  },
  'components/account/ShippingAdminConsole.tsx': READ,
  // F2: catalog, CRM, campaigns, retention, moderation and the buyer's account
  'components/account/catalog/ProductForm.tsx': LOADING,
  'components/account/catalog/ProductsPanel.tsx': LOADING,
  // FC 148: the table of the families says its results through the notice of the panel above.
  'components/account/catalog/FamilyForm.tsx': LOADING,
  'components/account/catalog/FamilyMergeForm.tsx': LOADING,
  'components/account/catalog/GalleryEditor.tsx': NONE,
  'components/account/catalog/BrandsPanel.tsx': LOADING,
  'components/account/catalog/FacetsPanel.tsx': LOADING,
  'components/account/catalog/TiposPanel.tsx': LOADING,
  'components/account/catalog/PublishPanel.tsx': NONE,
  'components/account/crm/CrmCustomerCard.tsx': READ,
  'components/account/crm/CrmTagsTab.tsx': SEARCHED,
  'components/account/campaigns/CampaignDraftForm.tsx': {
    output: 1,
    alert: 0,
    why: 'the estimate of the audience, a read that changes nothing',
  },
  'components/account/campaigns/CampaignActions.tsx': NONE,
  'components/account/AccountCampaignsConsole.tsx': NONE,
  'components/account/AdminRetentionConsole.tsx': READ,
  'components/account/AdminReviewsConsole.tsx': {
    output: 2,
    alert: 1,
    why: 'loading and failure of a read, and a search that found nothing',
  },
  'components/account/Account2faRecoveryPanel.tsx': NONE,
  'components/account/AccountForms.tsx': {
    output: 2,
    alert: 1,
    why: 'FormAlert for a read, the check of a reset link and the preparing of the secret',
  },
  'components/account/AccountProfileAddresses.tsx': LOADING,
  'components/account/AccountSecurity.tsx': {
    output: 3,
    alert: 0,
    why: 'the reads of the sessions, the devices and the second factor',
  },
  'components/account/AccountPrivacy.tsx': {
    output: 2,
    alert: 0,
    why: 'the reads of the consent and of the second factor',
  },
  'components/account/OrderReviewForm.tsx': NONE,
  'components/account/AccountReviews.tsx': READ,
  'components/checkout/CheckoutForm.tsx': {
    output: 1,
    alert: 1,
    why: 'what the pay button waits for, and the summary of the fields to fix',
  },
  'components/DeliveryLocationModal.tsx': READ,
};

const ROOT = join(__dirname, '..', '..');
const source = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const count = (text: string, pattern: RegExp) =>
  text.match(pattern)?.length ?? 0;

describe('the notices of the mutating components (FC 100 T2.3)', () => {
  it('audits at least the 31 components the contract names', () => {
    expect(Object.keys(MUTATING).length).toBeGreaterThanOrEqual(31);
  });

  it.each(Object.entries(WRAPPERS))(
    '%s renders the one ActionNotice',
    (name, file) => {
      const text = source(file);
      expect(text).toContain(`function ${name}(`);
      expect(text).toMatch(/<(?:ActionNotice|NoticeSlot)\b/);
    }
  );

  it.each(Object.keys(MUTATING))(
    '%s says its results through ActionNotice',
    (file) => {
      const text = source(file);
      const wrappers = ['ActionNotice', ...Object.keys(WRAPPERS)];
      expect(wrappers.some((name) => text.includes(`<${name}`))).toBe(true);
    }
  );

  it.each(Object.entries(MUTATING))(
    '%s shows no result outside the notice',
    (file, pinned) => {
      const text = source(file);
      expect({
        output: count(text, /<output\b/g),
        alert: count(text, /role="alert"/g),
      }).toEqual({ output: pinned.output, alert: pinned.alert });
    }
  );

  it('never builds markup out of a message', () => {
    for (const file of [...Object.keys(MUTATING), ...Object.values(WRAPPERS)])
      expect(source(file)).not.toContain('dangerouslySetInnerHTML');
  });
});
