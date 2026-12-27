"use client";

import { publicStaffName } from "@technova/clients/staff-name";
import { Alert, Button, ButtonLink, cx, formatDate, Input, Rating } from "@technova/ui";
import { IconStar } from "@technova/ui/icons";
import { useLocale, useTranslations, type Locale } from "next-intl";
import {
  useId,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  askQuestion,
  moreQuestions,
  moreReviews,
  myReview,
  saveReview,
  type MyReview,
  type ReviewFormState,
} from "../../../lib/actions/reviews.ts";
import { keepTyped, notify, safeAction, settle } from "../../../lib/safe-action.ts";
import {
  initial,
  PAGE_SIZE,
  REVIEW_LIMITS,
  type FieldError,
  type Question,
  type Review,
} from "../../../lib/reviews.ts";
import { SIGNED_IN_COOKIE } from "../../../lib/signed-in.ts";
import { Turnstile } from "../../Turnstile.tsx";

// Client parts of the product page's reviews and questions (issue 903; T-03 198:3675, 198:3758).
// Customer text is printed as text nodes only: React escapes it, nothing is rendered as HTML and
// no link in it is clickable. Strings come from the "reviews" messages.

const IDLE: ReviewFormState = { status: "idle" };
const link =
  "tap-target rounded-xs text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const userText = "text-body whitespace-pre-line wrap-anywhere text-fg-secondary";

/** The flag cookie (issue 788): false on the server, so the cached page is the same for all. */
function useSignedIn() {
  return useSyncExternalStore(
    () => () => {},
    () => document.cookie.split("; ").includes(`${SIGNED_IN_COOKIE}=1`),
    () => false,
  );
}

/**
 * Sends a form through a server action. Unlike a form `action`, the fields keep what the
 * shopper typed when the answer is an error (React resets a form after its action runs).
 */
function useSubmit(action: (prev: ReviewFormState, form: FormData) => Promise<ReviewFormState>) {
  const [state, setState] = useState(IDLE);
  const [pending, start] = useTransition();
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const send = safeAction<ReviewFormState>(action, () => ({ status: "failed" }), keepTyped);
    start(async () => setState(await send(IDLE, form)));
  };
  return { state, pending, onSubmit };
}

function useErrorText() {
  const t = useTranslations("reviews");
  const text: Record<FieldError, string> = {
    rating: t("errorRating"),
    short: t("errorShort"),
    long: t("errorLong"),
  };
  return (state: ReviewFormState, field: string) => {
    const e = state.errors?.[field];
    return e ? text[e] : undefined;
  };
}

/** What went wrong with a submit, other than a field error. */
function FormProblem({ state }: { state: ReviewFormState }) {
  const t = useTranslations("reviews");
  const tBot = useTranslations("turnstile");
  const text =
    state.status === "bot"
      ? tBot("failed")
      : state.status === "signin"
        ? t("signInAgain")
        : state.status === "forbidden"
          ? t("notBought")
          : state.status === "limited"
            ? t("limited")
            : state.status === "failed"
              ? t("failed")
              : null;
  return text ? (
    <Alert variant="error" live>
      {text}
    </Alert>
  ) : null;
}

function TextArea(props: {
  name: string;
  label: string;
  hint: string;
  rows: number;
  maxLength: number;
  defaultValue?: string;
  error?: string | undefined;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-body font-medium text-fg-primary">
        {props.label}
      </label>
      <textarea
        id={id}
        name={props.name}
        required
        rows={props.rows}
        maxLength={props.maxLength}
        defaultValue={props.defaultValue}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={`${id}-hint`}
        className={cx(
          "w-full rounded-input bg-surface-card px-3.5 py-3 text-body text-fg-primary outline-none placeholder:text-fg-muted focus-visible:shadow-focus",
          props.error
            ? "border-2 border-status-danger"
            : "border border-line-strong focus-visible:border-brand-primary",
        )}
      />
      <p
        id={`${id}-hint`}
        className={cx(
          "text-caption",
          props.error ? "text-status-danger-text" : "text-fg-secondary",
        )}
      >
        {props.error ?? props.hint}
      </p>
    </div>
  );
}

/** Five radio buttons drawn as stars; the chosen star and the ones before it are filled. */
function StarInput({ initialValue, error }: { initialValue: number; error?: string | undefined }) {
  const t = useTranslations("reviews");
  const [value, setValue] = useState(initialValue);
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="pb-1.5 text-body font-medium text-fg-primary">{t("yourRating")}</legend>
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <label
            key={n}
            className="tap-target cursor-pointer rounded-xs text-rating has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus-ring"
          >
            <input
              type="radio"
              name="rating"
              value={n}
              required
              checked={value === n}
              onChange={() => setValue(n)}
              className="sr-only"
            />
            <IconStar size={28} {...(n <= value ? { fill: "currentColor" } : {})} />
            <span className="sr-only">{t("stars", { count: n, n: String(n) })}</span>
          </label>
        ))}
        {value ? (
          <span aria-hidden className="self-center ps-2 text-body font-semibold text-fg-primary">
            {value}/5
          </span>
        ) : null}
      </div>
      {error ? <p className="text-caption text-status-danger-text">{error}</p> : null}
    </fieldset>
  );
}

function ReviewForm({
  productId,
  own,
  onCancel,
}: {
  productId: string;
  own: MyReview["review"];
  onCancel: () => void;
}) {
  const t = useTranslations("reviews");
  const err = useErrorText();
  const { state, pending, onSubmit } = useSubmit(saveReview);
  if (state.status === "sent") {
    return (
      <Alert variant="success" live>
        {t("sent")}
      </Alert>
    );
  }
  return (
    <form
      onSubmit={onSubmit}
      // The checks are the action's, so their messages come in the page's language (issue 2113).
      noValidate
      className="flex flex-col gap-4"
      data-testid="review-form"
    >
      <input type="hidden" name="product_id" value={productId} />
      {own?.status === "pending" ? <Alert variant="info">{t("pendingNote")}</Alert> : null}
      {own?.status === "rejected" ? <Alert variant="warning">{t("rejectedNote")}</Alert> : null}
      <FormProblem state={state} />
      <StarInput initialValue={own?.rating ?? 0} error={err(state, "rating")} />
      <Input
        name="title"
        label={t("reviewTitle")}
        maxLength={REVIEW_LIMITS.title}
        defaultValue={own?.title ?? ""}
        error={err(state, "title")}
      />
      <TextArea
        name="text"
        label={t("reviewText")}
        hint={t("textHint")}
        rows={5}
        maxLength={REVIEW_LIMITS.text}
        defaultValue={own?.text ?? ""}
        error={err(state, "text")}
      />
      <div>
        <Turnstile reset={state} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" loading={pending}>
            {t("submit")}
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            {t("cancel")}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** Where the sign-in link returns to: this product page. */
function loginHref(loginPath: string) {
  return `${loginPath}?next=${encodeURIComponent(window.location.pathname)}`;
}

/**
 * "Write a Review" (198:3678) and the form it opens. Signed out: a link to sign in. Signed in:
 * the backend says whether this account received the product, and returns the account's own
 * review so it can be edited.
 */
export function WriteReview({ productId, loginPath }: { productId: string; loginPath: string }) {
  const t = useTranslations("reviews");
  const signedIn = useSignedIn();
  const [mine, setMine] = useState<MyReview | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, start] = useTransition();
  const panelId = useId();

  const toggle = () => {
    if (open) return setOpen(false);
    start(async () => {
      const got = await settle(
        () => myReview(productId),
        () => undefined,
      );
      if (got === undefined) {
        notify("retry");
        return;
      }
      setMine(got);
      setOpen(true);
    });
  };

  if (!signedIn) {
    return (
      <ButtonLink
        variant="secondary"
        href={loginPath}
        onClick={(e) => {
          e.currentTarget.href = loginHref(loginPath);
        }}
        className="tap-target shrink-0"
      >
        {t("write")}
      </ButtonLink>
    );
  }
  return (
    <>
      <Button
        variant="secondary"
        onClick={toggle}
        loading={loading}
        aria-expanded={open}
        aria-controls={panelId}
        className="tap-target shrink-0"
      >
        {mine?.review ? t("edit") : t("write")}
      </Button>
      <div id={panelId} className="basis-full empty:hidden">
        {open && mine ? (
          !mine.signedIn ? (
            <Alert variant="info">
              <a href={loginPath} className={link}>
                {t("signInAgain")}
              </a>
            </Alert>
          ) : mine.canReview ? (
            <ReviewForm productId={productId} own={mine.review} onCancel={() => setOpen(false)} />
          ) : (
            <Alert variant="info">{t("notBought")}</Alert>
          )
        ) : null}
      </div>
    </>
  );
}

function ReviewItem({ review: r, store }: { review: Review; store: string }) {
  const t = useTranslations("reviews");
  const locale = useLocale() as Locale;
  return (
    <li className="flex flex-col gap-2 border-t border-line-default py-4" data-testid="review">
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-primary-soft text-body font-semibold text-brand-primary-text"
        >
          {initial(r.author)}
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-body font-semibold text-fg-primary">
            {r.author ?? t("customer")}
          </span>
          <span className="text-caption text-status-success-text">
            {formatDate(r.created_at, locale)}
            {r.verified_purchase ? ` · ${t("verified")}` : ""}
          </span>
        </div>
      </div>
      <Rating
        value={r.rating}
        size="sm"
        label={t("rated", { value: String(r.rating) })}
        className="w-fit"
      />
      {r.title ? (
        <p className="text-body font-semibold wrap-anywhere text-fg-primary">{r.title}</p>
      ) : null}
      <p className={userText}>{r.text}</p>
      {r.reply ? (
        <div className="flex flex-col gap-1 rounded-md bg-surface-page p-3">
          <span className="text-caption font-semibold text-fg-primary">
            {t("shopReply", { store })}
          </span>
          <p className={userText}>{r.reply.text}</p>
        </div>
      ) : null}
    </li>
  );
}

function More(props: {
  shown: number;
  total: number;
  onMore: () => void;
  pending: boolean;
  label: string;
}) {
  return props.shown < props.total ? (
    <Button variant="secondary" onClick={props.onMore} loading={props.pending} className="w-fit">
      {props.label}
    </Button>
  ) : null;
}

/** The approved reviews, newest first, with "Show more" (the next page from the server). */
export function ReviewList(props: {
  productId: string;
  initial: Review[];
  total: number;
  store: string;
}) {
  const t = useTranslations("reviews");
  const [items, setItems] = useState(props.initial);
  const [total, setTotal] = useState(props.total);
  const [pending, start] = useTransition();
  const more = () =>
    start(async () => {
      const next = await settle(
        () => moreReviews(props.productId, items.length),
        () => null,
      );
      if (!next) {
        notify("retry");
        return;
      }
      // A short page means the end, whatever the count said when the page was built.
      if (next.length < PAGE_SIZE) setTotal(items.length + next.length);
      setItems((now) => [...now, ...next.filter((r) => !now.some((x) => x.id === r.id))]);
    });
  if (!items.length) return null;
  return (
    <>
      <ul className="flex flex-col">
        {items.map((r) => (
          <ReviewItem key={r.id} review={r} store={props.store} />
        ))}
      </ul>
      <More
        shown={items.length}
        total={total}
        onMore={more}
        pending={pending}
        label={t("showMore")}
      />
    </>
  );
}

function QuestionItem({ question: q, store }: { question: Question; store: string }) {
  const t = useTranslations("reviews");
  return (
    <li
      className="flex flex-col gap-1.5 rounded-md bg-surface-page p-4 text-body"
      data-testid="question"
    >
      <p className="font-semibold whitespace-pre-line wrap-anywhere text-fg-primary">
        {t("q")} {q.question}
      </p>
      <p className={userText}>
        {t("a")} {q.answer}
      </p>
      {/* The staff member's name, or the shop's when the shop answered (issue 327). */}
      <p className="text-caption text-fg-secondary" data-testid="answered-by">
        {t("answeredBy", { name: publicStaffName(q.answered_by) ?? store })}
      </p>
    </li>
  );
}

/** The answered questions, with "Show more". */
export function QuestionList(props: {
  productId: string;
  initial: Question[];
  total: number;
  /** The shop's name. */
  store: string;
}) {
  const t = useTranslations("reviews");
  const [items, setItems] = useState(props.initial);
  const [total, setTotal] = useState(props.total);
  const [pending, start] = useTransition();
  const more = () =>
    start(async () => {
      const next = await settle(
        () => moreQuestions(props.productId, items.length),
        () => null,
      );
      if (!next) {
        notify("retry");
        return;
      }
      if (next.length < PAGE_SIZE) setTotal(items.length + next.length);
      setItems((now) => [...now, ...next.filter((q) => !now.some((x) => x.id === q.id))]);
    });
  if (!items.length) return null;
  return (
    <>
      <ul className="flex flex-col gap-4">
        {items.map((q) => (
          <QuestionItem key={q.id} question={q} store={props.store} />
        ))}
      </ul>
      <More
        shown={items.length}
        total={total}
        onMore={more}
        pending={pending}
        label={t("showMoreQuestions")}
      />
    </>
  );
}

function QuestionForm({ productId, onCancel }: { productId: string; onCancel: () => void }) {
  const t = useTranslations("reviews");
  const err = useErrorText();
  const { state, pending, onSubmit } = useSubmit(askQuestion);
  if (state.status === "sent") {
    return (
      <Alert variant="success" live>
        {t("questionSent")}
      </Alert>
    );
  }
  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-4"
      data-testid="question-form"
    >
      <input type="hidden" name="product_id" value={productId} />
      <FormProblem state={state} />
      <TextArea
        name="question"
        label={t("questionLabel")}
        hint={t("questionHint")}
        rows={3}
        maxLength={REVIEW_LIMITS.question}
        error={err(state, "question")}
      />
      <div>
        <Turnstile reset={state} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" loading={pending}>
            {t("questionSubmit")}
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            {t("cancel")}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** "Ask a Question" (198:3761) and its form. Signed out: a link to sign in. */
export function AskQuestion({ productId, loginPath }: { productId: string; loginPath: string }) {
  const t = useTranslations("reviews");
  const signedIn = useSignedIn();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (!signedIn) {
    return (
      <ButtonLink
        variant="primary"
        href={loginPath}
        onClick={(e) => {
          e.currentTarget.href = loginHref(loginPath);
        }}
        className="tap-target shrink-0"
      >
        {t("ask")}
      </ButtonLink>
    );
  }
  return (
    <>
      <Button
        variant="primary"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={panelId}
        className="tap-target shrink-0"
      >
        {t("ask")}
      </Button>
      <div id={panelId} className="basis-full empty:hidden">
        {open ? <QuestionForm productId={productId} onCancel={() => setOpen(false)} /> : null}
      </div>
    </>
  );
}

/**
 * A link in the rating row (198:3378, 198:3380) that opens a tab of the details card and scrolls
 * to it. Without JavaScript it is a plain link to the card.
 */
export function TabLink({
  tab,
  href,
  children,
}: {
  tab: string;
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      onClick={() =>
        document.querySelector<HTMLElement>(`[role="tab"][id$="-tab-${tab}"]`)?.click()
      }
      className="tap-target rounded-xs font-medium text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      {children}
    </a>
  );
}
