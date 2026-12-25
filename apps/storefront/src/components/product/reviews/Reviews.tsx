import { formatNumber, Rating } from "@technova/ui";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getTranslations, type getMessages } from "next-intl/server";
import { href } from "../../../lib/catalog/categories.ts";
import { barPercent, STARS, type QuestionPage, type ReviewPage } from "../../../lib/reviews.ts";
import { routes } from "../../../lib/routes.ts";
import { AskQuestion, QuestionList, ReviewList, TabLink, WriteReview } from "./client.tsx";

// Reviews and questions on the product page (issue 903): the rating row under the title
// (T-03 198:3371), Ratings & Reviews (198:3675) and Questions (198:3758). Server-rendered from
// the cached approved reviews and answered questions; the forms and "Show more" are client parts.

export const REVIEWS_TAB = "reviews";
export const QUESTIONS_TAB = "questions";

type Common = { locale: Locale; messages: Awaited<ReturnType<typeof getMessages>> };

/** Only the "reviews" strings go to the browser. */
function Strings({ locale, messages, children }: Common & { children: React.ReactNode }) {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={{ reviews: messages.reviews, turnstile: messages.turnstile }}
    >
      {children}
    </NextIntlClientProvider>
  );
}

/**
 * "★★★★☆ 4.7 (36 reviews) | 9 questions": each part only when it has a real number behind it,
 * nothing at all for a product with no approved review and no answered question.
 */
export async function RatingRow({
  reviews,
  questions,
  locale,
  target,
  className,
}: {
  reviews: ReviewPage;
  questions: QuestionPage;
  locale: Locale;
  /** `#id` of the tabs card. */
  target: string;
  className?: string;
}) {
  const { average, count } = reviews.summary;
  const rated = average !== null && count > 0;
  if (!rated && !questions.count) return null;
  const t = await getTranslations({ locale, namespace: "reviews" });
  return (
    <p className={className} data-testid="rating-row">
      {rated ? (
        <>
          {/* The number is in the link beside the stars, so the stars carry no second one. */}
          <Rating
            value={average}
            showValue={false}
            label={t("ratedCount", {
              value: average.toFixed(1),
              count,
              n: formatNumber(count),
            })}
          />
          <TabLink tab={REVIEWS_TAB} href={target}>
            {t("summaryLink", { value: average.toFixed(1), count, n: formatNumber(count) })}
          </TabLink>
        </>
      ) : null}
      {rated && questions.count ? (
        <span aria-hidden className="text-line-strong">
          |
        </span>
      ) : null}
      {questions.count ? (
        <TabLink tab={QUESTIONS_TAB} href={target}>
          {t("questionsLink", { count: questions.count, n: formatNumber(questions.count) })}
        </TabLink>
      ) : null}
    </p>
  );
}

const card =
  "flex flex-col rounded-card-phone border border-line-default bg-surface-card p-3.5 md:rounded-card md:p-6";
const cardHead = "flex flex-wrap items-center justify-between gap-x-4 gap-y-3";
const cardTitle = "text-h3 text-fg-primary md:text-h2";

/** Ratings & Reviews (198:3675): average, reviews per star, the list and the write control. */
export async function ReviewsPanel({
  productId,
  reviews,
  store,
  locale,
  messages,
}: Common & { productId: string; reviews: ReviewPage; store: string }) {
  const t = await getTranslations({ locale, namespace: "reviews" });
  const { summary } = reviews;
  return (
    <div className={`${card} gap-4 md:gap-5`} data-testid="reviews-panel">
      <Strings locale={locale} messages={messages}>
        <div className={cardHead}>
          <h2 className={cardTitle}>{t("title")}</h2>
          <WriteReview productId={productId} loginPath={href(routes.login, locale)} />
        </div>
        {summary.average !== null && summary.count > 0 ? (
          <div className="flex flex-wrap items-start gap-x-10 gap-y-4">
            <div className="flex flex-col items-center gap-1.5">
              <span className="text-display text-fg-primary">{summary.average.toFixed(1)}</span>
              <Rating
                value={summary.average}
                size="lg"
                showValue={false}
                label={t("rated", { value: summary.average.toFixed(1) })}
              />
              <span className="text-caption text-fg-secondary">
                {t("verifiedRatings", { count: summary.count, n: formatNumber(summary.count) })}
              </span>
            </div>
            <ul className="flex min-w-0 flex-1 flex-col gap-2">
              {STARS.map((star) => {
                const n = summary.distribution[String(star)] ?? 0;
                return (
                  <li
                    key={star}
                    className="flex items-center gap-2.5 text-caption"
                    aria-label={t("starCount", { star: String(star), n: formatNumber(n) })}
                  >
                    <span aria-hidden className="w-6 shrink-0 font-semibold text-fg-secondary">
                      {star} ★
                    </span>
                    <span
                      aria-hidden
                      className="h-2 max-w-70 flex-1 overflow-hidden rounded-full bg-line-default"
                    >
                      <span
                        className="block h-2 rounded-full bg-status-warning"
                        style={{ width: `${barPercent(summary, star)}%` }}
                      />
                    </span>
                    <span aria-hidden className="w-6 shrink-0 text-fg-muted">
                      {formatNumber(n)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <p className="text-body text-fg-secondary">{t("none")}</p>
        )}
        <ReviewList
          productId={productId}
          initial={reviews.reviews}
          total={reviews.count}
          store={store}
        />
      </Strings>
    </div>
  );
}

/** Questions (198:3758): the answered questions and the ask control. */
export async function QuestionsPanel({
  productId,
  questions,
  store,
  locale,
  messages,
}: Common & { productId: string; questions: QuestionPage; store: string }) {
  const t = await getTranslations({ locale, namespace: "reviews" });
  return (
    <div className={`${card} gap-4`} data-testid="questions-panel">
      <Strings locale={locale} messages={messages}>
        <div className={cardHead}>
          <h2 className={cardTitle}>
            {questions.count
              ? t("questionsTitle", { n: formatNumber(questions.count) })
              : t("questionsTitleNone")}
          </h2>
          <AskQuestion productId={productId} loginPath={href(routes.login, locale)} />
        </div>
        {questions.count ? null : <p className="text-body text-fg-secondary">{t("noQuestions")}</p>}
        <QuestionList
          productId={productId}
          initial={questions.questions}
          total={questions.count}
          store={store}
        />
      </Strings>
    </div>
  );
}
