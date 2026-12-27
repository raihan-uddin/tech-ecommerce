import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminCustomer, DetailWidgetProps } from "@medusajs/framework/types";
import { Alert, Button, Checkbox, Container, Input, Label, Select, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Help, PageHeader } from "../components/notices";
import { useLang, type Text as Pair } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiPost, errorText } from "../lib/sdk";
import { OWNER_ROLE } from "../lib/staff";

type Proof = "recent_order" | "id_with_name";
const PROOFS: { value: Proof; label: Pair }[] = [
  {
    value: "recent_order",
    label: { en: "They described a recent order", bn: "সাম্প্রতিক একটি অর্ডারের বিবরণ দিয়েছেন" },
  },
  {
    value: "id_with_name",
    label: {
      en: "They showed an ID with the name on this account in the showroom",
      bn: "শোরুমে এসে এই অ্যাকাউন্টের নামের সাথে মেলে এমন পরিচয়পত্র দেখিয়েছেন",
    },
  },
];

/**
 * A customer who forgot the password of an account without an email (issue 2000): the Owner has
 * the shop send a link to the customer's address. The email is added only when the customer opens
 * it and enters the number they sign in with. After sending, the card stays (also once the email
 * is there) with what to tell the customer. `POST /admin/customers/:id/email-recovery` checks the role and writes the activity log.
 */
const CustomerEmailRecoveryWidget = ({ data: customer }: DetailWidgetProps<AdminCustomer>) => {
  const { lang, t } = useLang();
  const { me } = usePermissions();
  const [email, setEmail] = useState("");
  const [locale, setLocale] = useState<"en" | "bn">("en");
  const [called, setCalled] = useState(false);
  const [proof, setProof] = useState<Proof | "">("");
  /** The customer a link was sent for on this visit: the page may move on to another one. */
  const [sentTo, setSentTo] = useState("");
  const send = useMutation({
    mutationFn: () =>
      apiPost(`/admin/customers/${customer.id}/email-recovery`, {
        new_email: email.trim(),
        locale,
        called_number: called,
        proof,
      }),
    onSuccess: () => {
      setSentTo(customer.id);
      setEmail("");
      setCalled(false);
      setProof("");
    },
    onError: (err) => toast.error(t(errorText(err))),
  });
  const sent = sentTo === customer.id;
  // The button is disabled again after sending: what to tell the customer takes the focus it had.
  const told = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sent) told.current?.focus();
  }, [sent, send.submittedAt]);
  // Medusa's page does not read the customer again by itself: do it when staff come back to the
  // tab, so that the email shows once the customer has opened the link.
  const qc = useQueryClient();
  const waiting = sent && !customer.email;
  useEffect(() => {
    if (!waiting) return;
    const read = () => {
      if (!document.hidden) void qc.invalidateQueries({ queryKey: ["customers"] });
    };
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [qc, waiting]);
  if (me?.role !== OWNER_ROLE || !customer.has_account || (customer.email && !sent)) return null;

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Forgot the password, no email", bn: "পাসওয়ার্ড ভুলে গেছেন, ইমেইল নেই" }}
        help={{
          en: "This account has no email, so the customer cannot get a new password. After the two checks below, the shop sends a link to the customer's email address. The address is added only when the customer opens that link and enters the mobile number they sign in with. After that, they press “Forgot password?” on the login page of the shop.",
          bn: "এই অ্যাকাউন্টে ইমেইল নেই, তাই গ্রাহক নতুন পাসওয়ার্ড নিতে পারছেন না। নিচের দুটি বিষয় যাচাই করার পর শপ গ্রাহকের ইমেইল ঠিকানায় একটি লিংক পাঠাবে। গ্রাহক লিংকটি খুলে, যে মোবাইল নম্বর দিয়ে লগইন করেন সেটি লিখলে তবেই ঠিকানাটি যোগ হবে। এরপর তিনি ওয়েবসাইটের লগইন পেজে “পাসওয়ার্ড ভুলে গেছেন?” চাপবেন।",
        }}
        level="h2"
        langSwitch={false}
      />
      <div
        ref={told}
        tabIndex={-1}
        role="status"
        lang={lang}
        className="focus-visible:shadow-borders-interactive-with-focus outline-none"
      >
        {sent ? (
          <Alert variant="success" className="m-6">
            {t({
              en: "The link is sent. Tell the customer: open it within 30 minutes and enter the mobile number you sign in with. If it is not in the inbox, look in the spam folder. When the email shows on this page, call the customer's number once more and tell them. Did they not add it themselves? Tell our support at once.",
              bn: "লিংক পাঠানো হয়েছে। গ্রাহককে বলুন: 30 মিনিটের মধ্যে লিংকটি খুলে, যে মোবাইল নম্বর দিয়ে লগইন করেন সেটি লিখতে হবে। ইনবক্সে না পেলে স্প্যাম ফোল্ডার দেখতে হবে। এই পেজে ইমেইলটি দেখা গেলে গ্রাহকের নম্বরে আরেকবার কল করে জানিয়ে দিন। তিনি নিজে এটি যোগ করেননি? সাথে সাথে আমাদের সাপোর্টকে জানান।",
            })}
          </Alert>
        ) : null}
      </div>
      <form
        hidden={!!customer.email}
        lang={lang}
        className="flex flex-col items-start gap-y-4 px-6 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        <div className="flex items-start gap-x-2">
          <Checkbox
            id="email_recovery_called"
            className="shrink-0"
            checked={called}
            onCheckedChange={(on) => setCalled(on === true)}
          />
          <Label htmlFor="email_recovery_called">
            {t({
              en: "I called the number of this account myself and spoke to the customer",
              bn: "আমি নিজে এই অ্যাকাউন্টের নম্বরে কল করে গ্রাহকের সাথে কথা বলেছি",
            })}
          </Label>
        </div>
        <div className="flex w-full max-w-sm flex-col gap-y-1">
          <Label htmlFor="email_recovery_proof">
            {t({ en: "Second check", bn: "দ্বিতীয় যাচাই" })}
          </Label>
          <Select value={proof} onValueChange={(v) => setProof(v as Proof)}>
            <Select.Trigger id="email_recovery_proof" aria-describedby="email_recovery_help">
              <Select.Value placeholder={t({ en: "Choose", bn: "বেছে নিন" })} />
            </Select.Trigger>
            <Select.Content>
              {PROOFS.map(({ value, label }) => (
                <Select.Item key={value} value={value}>
                  {t(label)}
                </Select.Item>
              ))}
            </Select.Content>
          </Select>
        </div>
        <div id="email_recovery_help">
          <Help
            en="Someone who calls you is not enough: call the number yourself. Let the customer describe the order, and do not give any details yourself. Do not send a link if the account has no orders and no name, or if the customer no longer has the number. They can order without an account, or make a new account with another mobile number. This number cannot be used to register again."
            bn="কেউ আপনাকে কল করলেই হবে না: নিজে ওই নম্বরে কল করুন। অর্ডারের বিবরণ গ্রাহককেই বলতে দিন, নিজে কিছু বলে দেবেন না। অ্যাকাউন্টে কোনো অর্ডার ও নাম না থাকলে, কিংবা নম্বরটি গ্রাহকের কাছে আর না থাকলে লিংক পাঠাবেন না। তিনি অ্যাকাউন্ট ছাড়াই অর্ডার করতে পারেন, অথবা অন্য মোবাইল নম্বর দিয়ে নতুন অ্যাকাউন্ট খুলতে পারেন। এই নম্বর দিয়ে আবার অ্যাকাউন্ট খোলা যায় না।"
          />
        </div>
        <div className="flex w-full max-w-sm flex-col gap-y-1">
          <Label htmlFor="email_recovery_address">
            {t({ en: "The customer's email address", bn: "গ্রাহকের ইমেইল ঠিকানা" })}
          </Label>
          <Input
            id="email_recovery_address"
            type="email"
            autoComplete="off"
            maxLength={254}
            aria-describedby="email_recovery_address_help"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <div id="email_recovery_address_help">
            <Help
              en="Read the address back to the customer, letter by letter."
              bn="ঠিকানাটি অক্ষর ধরে ধরে গ্রাহককে পড়ে শুনিয়ে মিলিয়ে নিন।"
            />
          </div>
        </div>
        <div className="flex w-full max-w-sm flex-col gap-y-1">
          <Label htmlFor="email_recovery_locale">
            {t({ en: "Language of the email", bn: "ইমেইলের ভাষা" })}
          </Label>
          <Select value={locale} onValueChange={(v) => setLocale(v as "en" | "bn")}>
            <Select.Trigger id="email_recovery_locale">
              <Select.Value />
            </Select.Trigger>
            <Select.Content>
              <Select.Item value="en">English</Select.Item>
              <Select.Item value="bn">বাংলা</Select.Item>
            </Select.Content>
          </Select>
        </div>
        <Button
          type="submit"
          size="small"
          variant="secondary"
          disabled={!email.trim() || !called || !proof}
          isLoading={send.isPending}
        >
          {t({ en: "Send the link", bn: "লিংক পাঠান" })}
        </Button>
      </form>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "customer.details.after" });

export default CustomerEmailRecoveryWidget;
