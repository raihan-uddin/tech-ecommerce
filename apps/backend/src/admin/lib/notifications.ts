import {
  EMAIL_OFF_BY_DEFAULT,
  NOTIFICATION_EVENTS,
  REVIEW_REQUEST_DAYS,
  type EventChannels,
  type NotificationEvent,
  type NotificationsSettings,
  type TextPair,
} from "@technova/clients/notifications";

/**
 * The editor's copy of one event. A missing saved channel is the default: email on with no
 * text (the built-in message), SMS and push off.
 */
export type ChannelDraft = {
  email: { enabled: boolean; subject: TextPair; body: TextPair };
  sms: { enabled: boolean; body: TextPair };
  push: { enabled: boolean; body: TextPair };
};

export type NotificationDraft = Record<NotificationEvent, ChannelDraft>;

const pair = (value?: TextPair): TextPair => ({ en: value?.en ?? "", bn: value?.bn ?? "" });
const blankPair = (): TextPair => ({ en: "", bn: "" });

/** The defaults of an event: its email is on, except one that is off until switched on. */
export function blankChannel(event?: NotificationEvent): ChannelDraft {
  const emailOn = !event || !EMAIL_OFF_BY_DEFAULT.includes(event);
  return {
    email: { enabled: emailOn, subject: blankPair(), body: blankPair() },
    sms: { enabled: false, body: blankPair() },
    push: { enabled: false, body: blankPair() },
  };
}

/** The form for a saved setting. Events with nothing saved stay on the defaults. */
export function draftFromSaved(saved: NotificationsSettings | null | undefined): NotificationDraft {
  const draft = {} as NotificationDraft;
  for (const event of NOTIFICATION_EVENTS) {
    const row = saved?.templates?.[event];
    const blank = blankChannel(event);
    draft[event] = {
      email: row?.email
        ? {
            enabled: row.email.enabled,
            subject: pair(row.email.subject),
            body: pair(row.email.body),
          }
        : blank.email,
      sms: row?.sms ? { enabled: row.sms.enabled, body: pair(row.sms.body) } : blank.sms,
      push: row?.push ? { enabled: row.push.enabled, body: pair(row.push.body) } : blank.push,
    };
  }
  return draft;
}

const textBlank = (value: TextPair) => !value.en.trim() && !value.bn.trim();

/**
 * What to store for one event. Email on its default switch with no text is omitted (the
 * built-in message, or nothing for an email that is off by default). A changed switch is stored
 * even when the text is empty. SMS and push off with no text are omitted.
 * An enabled SMS or push with an empty body is stored and sends nothing.
 */
export function channelToSave(
  draft: ChannelDraft,
  event?: NotificationEvent,
): EventChannels | undefined {
  const out: EventChannels = {};
  const emailBlank = textBlank(draft.email.subject) && textBlank(draft.email.body);
  // The default switch with no text: omit. Anything else: store the switch.
  if (draft.email.enabled !== blankChannel(event).email.enabled || !emailBlank) {
    out.email = {
      enabled: draft.email.enabled,
      subject: pair(draft.email.subject),
      body: pair(draft.email.body),
    };
  }
  for (const channel of ["sms", "push"] as const) {
    const row = draft[channel];
    if (!row.enabled && textBlank(row.body)) continue;
    out[channel] = { enabled: row.enabled, body: pair(row.body) };
  }
  if (!out.email && !out.sms && !out.push) return undefined;
  return out;
}

/**
 * The whole setting. Events still on the defaults are left out, and so is the review request
 * delay (`days`, issue 559) while it is the default.
 */
export function notificationsToSave(
  draft: NotificationDraft,
  days: number = REVIEW_REQUEST_DAYS.default,
): NotificationsSettings {
  const templates: NotificationsSettings["templates"] = {};
  for (const event of NOTIFICATION_EVENTS) {
    const saved = channelToSave(draft[event], event);
    if (saved) templates[event] = saved;
  }
  return days === REVIEW_REQUEST_DAYS.default
    ? { templates }
    : { templates, review_request_days: days };
}

/** Reset one event to the built-in email and SMS and push off. */
export function resetEvent(draft: NotificationDraft, event: NotificationEvent): NotificationDraft {
  return { ...draft, [event]: blankChannel(event) };
}
