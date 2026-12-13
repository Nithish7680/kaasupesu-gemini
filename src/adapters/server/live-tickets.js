// One-use tickets for the live call, and the checks on what a browser may ask for. A ticket holds bill facts that the
// server validated, so no text from the browser ever reaches the instructions of the model.
import { daysBetween } from '../../parse.js';
import { ticketKey } from '../../application/state-port.js';

export const TICKET_TTL_MS = 60_000;
export const LANGUAGES = Object.freeze(['hi', 'ta', 'en']);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const BILL_ID = /^[a-z0-9-]{1,40}$/;
const MAX_AMOUNT = 100_000_000; // ₹10 crore
const MAX_BILL_AGE_DAYS = 366;

const isIsoDate = (value) => typeof value === 'string' && ISO_DATE.test(value)
  && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

// Returns { ctx } for a valid request, or { error } with the name of the first bad field.
export function billFromRequest(body, { contacts, owner, today }) {
  const contact = contacts.find((candidate) => candidate.id === body?.contactId);
  if (!contact) return { error: 'contactId' };
  if (!BILL_ID.test(String(body.billId ?? ''))) return { error: 'billId' };
  if (!Number.isInteger(body.amount) || body.amount < 1 || body.amount > MAX_AMOUNT) return { error: 'amount' };
  if (!isIsoDate(body.billDate) || body.billDate > today || daysBetween(body.billDate, today) > MAX_BILL_AGE_DAYS) {
    return { error: 'billDate' };
  }
  if (body.promisedDate != null && !isIsoDate(body.promisedDate)) return { error: 'promisedDate' };
  if (body.language != null && !LANGUAGES.includes(body.language)) return { error: 'language' };
  const bill = { id: body.billId, contactId: contact.id, amount: body.amount, billDate: body.billDate,
    promisedDate: body.promisedDate ?? null, language: body.language ?? null, paid: false, disputed: false, calls: [] };
  return { ctx: { bill, contact, owner, today } };
}

// A ticket id is the one the server made, so anything else is refused before the store is asked.
const TICKET_ID = /^[\w-]{1,64}$/;

// Tickets live in a state store (memory, or Redis on a public service), so a ticket can be used once on any instance.
export function createTicketStore({ store, randomId }) {
  return {
    async issue(ctx) {
      const id = randomId();
      await store.put(ticketKey(id), ctx, TICKET_TTL_MS);
      return id;
    },
    // The ticket is read and deleted in one step: a second try gets null, and so does one after 60 seconds.
    async redeem(id) {
      return typeof id === 'string' && TICKET_ID.test(id) ? store.take(ticketKey(id)) : null;
    },
  };
}

// The socket must come from the page that this server serves.
export const sameOrigin = (origin, host) => Boolean(origin && host) && [`http://${host}`, `https://${host}`].includes(origin);
