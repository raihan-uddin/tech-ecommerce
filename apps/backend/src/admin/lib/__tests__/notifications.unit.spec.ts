import { previewNotification, type NotificationsSettings } from "@technova/clients/notifications";
import {
  blankChannel,
  channelToSave,
  draftFromSaved,
  notificationsToSave,
  resetEvent,
} from "../notifications";

describe("notification editor (issue 368)", () => {
  it("previews Bangla in Hind Siliguri's text, with Latin digits and ৳", () => {
    const saved: NotificationsSettings = {
      templates: {
        order_placed: {
          sms: {
            enabled: true,
            body: { en: "", bn: "{customer_name}, অর্ডার {order_no}, মোট {total}" },
          },
        },
      },
    };
    const preview = previewNotification(saved, "order_placed", "sms", "bn");
    expect(preview.text).toBe("করিম আহমেদ, অর্ডার 1042, মোট ৳12,500");
    expect(preview.text).not.toMatch(/[০-৯]/);
    expect(preview.segments).toMatchObject({ encoding: "ucs2", segments: 1, limit: 70 });
  });

  it("shows the review request email as off, and stores it once it is switched on (issue 559)", () => {
    const draft = draftFromSaved(null);
    expect(draft.review_request.email.enabled).toBe(false);
    expect(draft.order_placed.email.enabled).toBe(true);
    expect(notificationsToSave(draft)).toEqual({ templates: {} });
    const on = {
      ...draft,
      review_request: {
        ...draft.review_request,
        email: { ...draft.review_request.email, enabled: true },
      },
    };
    const saved = notificationsToSave(on);
    expect(saved.templates?.review_request?.email?.enabled).toBe(true);
    expect(draftFromSaved(saved).review_request.email.enabled).toBe(true);
    expect(notificationsToSave(resetEvent(on, "review_request"))).toEqual({ templates: {} });
  });

  it("stores the review request delay only when it is not the default (issue 559)", () => {
    const draft = draftFromSaved({ templates: {}, review_request_days: 7 });
    expect(notificationsToSave(draft, 3)).toEqual({ templates: {} });
    expect(notificationsToSave(draft, 7)).toEqual({ templates: {}, review_request_days: 7 });
  });

  it("omits a blank enabled email, stores a switched-off email, and drops a reset event", () => {
    const draft = draftFromSaved(null);
    expect(channelToSave(draft.order_placed)).toBeUndefined();
    expect(notificationsToSave(draft)).toEqual({ templates: {} });

    const off = {
      ...draft,
      order_placed: {
        ...blankChannel(),
        email: { enabled: false, subject: { en: "", bn: "" }, body: { en: "", bn: "" } },
      },
    };
    expect(notificationsToSave(off).templates.order_placed?.email?.enabled).toBe(false);

    const smsOn = {
      ...draft,
      order_shipped: {
        ...blankChannel(),
        sms: { enabled: true, body: { en: "", bn: "" } },
      },
    };
    expect(notificationsToSave(smsOn).templates.order_shipped?.sms).toEqual({
      enabled: true,
      body: { en: "", bn: "" },
    });

    const edited = {
      ...draft,
      order_placed: {
        ...blankChannel(),
        email: {
          enabled: true,
          subject: { en: "Hi {customer_name}", bn: "" },
          body: { en: "Thanks", bn: "" },
        },
      },
    };
    expect(notificationsToSave(resetEvent(edited, "order_placed"))).toEqual({ templates: {} });
  });
});
