import {CheckCircle2} from 'lucide-react';
import React, {useState} from 'react';
import {apiFetch} from '../lib/api.ts';

interface Props {
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export const TradeInView: React.FC<Props> = ({onNotify}) => {
  const [form, setForm] = useState({
    ownerName: '',
    ownerEmail: '',
    ownerPhone: '',
    brand: '',
    model: '',
    year: 2022,
    kmDriven: 12000,
    regCity: 'Bengaluru',
    expectedPrice: 125000,
    conditionNotes: '',
    dpdpConsent: false,
  });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/v1/trade-ins', {
        method: 'POST',
        body: JSON.stringify({...form, honeypot: ''}),
      });
      setSubmitted(true);
      onNotify('Valuation request submitted to our procurement desk!', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Submission failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  if (submitted) {
    return (
      <div className="max-w-xl mx-4 sm:mx-auto my-12 rounded-xl bg-white dark:bg-[#13161B] border border-neutral-200 dark:border-neutral-800 p-8 text-center space-y-3">
        <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
        <h2 className="text-xl font-bold">Valuation Request Received</h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Our inspection specialist will review your {form.year} {form.brand} {form.model} and contact you within 4 business hours.
        </p>
        <button
          type="button"
          onClick={() => setSubmitted(false)}
          className="px-4 py-2 rounded-lg bg-[#C84B16] text-white text-xs font-semibold"
        >
          Submit Another Bike
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Sell or Trade-In Your Motorcycle</h1>
        <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
          Get a fair market quote, instant IMPS bank payout upon inspection, and full RTO RC transfer handling.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="rounded-xl bg-white dark:bg-[#13161B] border border-neutral-200 dark:border-neutral-800 p-6 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            required
            placeholder="Your Name"
            value={form.ownerName}
            onChange={(e) => setForm({...form, ownerName: e.target.value})}
            className="px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <input
            type="email"
            required
            placeholder="Email"
            value={form.ownerEmail}
            onChange={(e) => setForm({...form, ownerEmail: e.target.value})}
            className="px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <input
            type="tel"
            required
            placeholder="Phone (e.g. +91 98450 24680)"
            value={form.ownerPhone}
            onChange={(e) => setForm({...form, ownerPhone: e.target.value})}
            className="px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            required
            placeholder="Brand (e.g. Royal Enfield)"
            value={form.brand}
            onChange={(e) => setForm({...form, brand: e.target.value})}
            className="px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <input
            type="text"
            required
            placeholder="Model (e.g. Meteor 350)"
            value={form.model}
            onChange={(e) => setForm({...form, model: e.target.value})}
            className="px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
          <input
            type="text"
            required
            placeholder="Registration City"
            value={form.regCity}
            onChange={(e) => setForm({...form, regCity: e.target.value})}
            className="px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-neutral-500 mb-1">Model Year</label>
            <input
              type="number"
              required
              value={form.year}
              onChange={(e) => setForm({...form, year: Number(e.target.value)})}
              className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs text-neutral-500 mb-1">Odometer (km)</label>
            <input
              type="number"
              required
              value={form.kmDriven}
              onChange={(e) => setForm({...form, kmDriven: Number(e.target.value)})}
              className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs text-neutral-500 mb-1">Expected Price (INR)</label>
            <input
              type="number"
              required
              value={form.expectedPrice}
              onChange={(e) => setForm({...form, expectedPrice: Number(e.target.value)})}
              className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm font-mono-tabular"
            />
          </div>
        </div>

        <textarea
          rows={3}
          placeholder="Service history, accessories, tyre condition, or scratches..."
          value={form.conditionNotes}
          onChange={(e) => setForm({...form, conditionNotes: e.target.value})}
          className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-sm"
        />

        <label className="flex items-start gap-2 text-xs text-neutral-600 dark:text-neutral-400">
          <input
            type="checkbox"
            required
            checked={form.dpdpConsent}
            onChange={(e) => setForm({...form, dpdpConsent: e.target.checked})}
            className="mt-0.5 accent-[#C84B16]"
          />
          <span>
            I consent to Dakshin Motors contacting me regarding this vehicle valuation in compliance with the DPDP Act, 2023.
          </span>
        </label>

        <button
          type="submit"
          disabled={busy}
          className="px-6 py-3 rounded-lg bg-[#C84B16] hover:bg-[#AD3E10] text-white text-sm font-semibold disabled:opacity-50"
        >
          {busy ? 'Submitting...' : 'Request Valuation Quote'}
        </button>
      </form>
    </div>
  );
};
