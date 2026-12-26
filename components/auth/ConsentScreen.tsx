'use client';

import React, { useState } from 'react';
import { ShieldCheck, Database, Smartphone, UserCheck, Cloud, Languages, LogOut, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useApp } from '@/context/AppContext';
import { saveUserConsent } from '@/lib/consent';

interface ConsentScreenProps {
  userId: string;
  userEmail?: string;
  onAccept: () => void;
  onSignOut: () => void;
}

export function ConsentScreen({ userId, userEmail, onAccept, onSignOut }: ConsentScreenProps) {
  const { language, setLanguage } = useApp();
  const isTe = language === 'te';
  const [checked, setChecked] = useState(false);

  const handleAccept = () => {
    if (!checked) return;
    saveUserConsent(userId);
    onAccept();
  };

  return (
    <div className="min-h-screen bg-background flex flex-col justify-center items-center px-4 py-10">
      <div className="w-full max-w-xl rounded-2xl border bg-card p-6 sm:p-8 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="grid size-11 place-items-center rounded-xl bg-primary/10 text-primary">
              <ShieldCheck className="size-6" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                {isTe ? 'డేటా & గోప్యతా సమ్మతి' : 'Data & Privacy Consent'}
              </p>
              <h1 className="text-xl font-bold font-sora tracking-tight text-foreground">
                {isTe ? 'మీ ఆర్థిక డేటా భద్రత' : 'Your Financial Data & Privacy'}
              </h1>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLanguage(isTe ? 'en' : 'te')}
            className="text-xs font-semibold shrink-0 cursor-pointer"
          >
            <Languages className="size-3.5 mr-1.5" />
            {isTe ? 'English' : 'తెలుగు'}
          </Button>
        </div>

        <p className="mt-4 text-xs text-muted-foreground leading-relaxed">
          {isTe
            ? 'మీ వ్యాపార మరియు ఆర్థిక వివరాలను సేవ్ చేసే ముందు, మేము ఏ సమాచారాన్ని నిల్వ చేస్తామో మరియు మీరు దాన్ని ఎలా నియంత్రించవచ్చో దయచేసి సమీక్షించండి.'
            : 'Before any financial or business records are saved for your account, please review what RuralCred Advisor stores and how you stay in control.'}
          {userEmail ? (
            <span className="block mt-1 font-medium text-foreground">
              {isTe ? 'ఖాతా:' : 'Account:'} {userEmail}
            </span>
          ) : null}
        </p>

        <div className="mt-5 space-y-3">
          <div className="rounded-xl border bg-muted/20 p-3.5 flex items-start gap-3">
            <Database className="size-4 text-primary mt-0.5 shrink-0" />
            <div>
              <h2 className="text-xs font-bold text-foreground">
                {isTe ? 'నిల్వ చేయబడే ఆర్థిక & వ్యాపార డేటా' : 'Financial & Business Data Stored'}
              </h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground leading-relaxed">
                {isTe
                  ? 'మీ వ్యాపార ప్రొఫైల్, డిజిటల్ లాగ్‌బుక్ ఆదాయ/ఖర్చు ఎంట్రీలు, ఖాతా (కస్టమర్/సరఫరాదారు క్రెడిట్) మరియు AI సలహా చరిత్ర మీ ఖాతాకు మాత్రమే ప్రత్యేకంగా నిల్వ చేయబడతాయి.'
                  : 'Your business profile, Digital Logbook transactions, Khata credit ledger, and AI advisory history are stored strictly scoped to your user account.'}
              </p>
            </div>
          </div>

          <div className="rounded-xl border bg-muted/20 p-3.5 flex items-start gap-3">
            <Smartphone className="size-4 text-primary mt-0.5 shrink-0" />
            <div>
              <h2 className="text-xs font-bold text-foreground">
                {isTe ? 'ఆఫ్‌లైన్ & లోకల్ కాషింగ్' : 'Offline & Local Device Caching'}
              </h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground leading-relaxed">
                {isTe
                  ? 'నెట్‌వర్క్ లేని సమయంలో కూడా యాప్ పనిచేయడానికి మీ పరికరంలోని స్థానిక నిల్వ (localStorage)లో డేటా కాష్ చేయబడుతుంది.'
                  : 'Records are cached in your browser local storage so core logbook and deterministic finance tools work offline and sync per user.'}
              </p>
            </div>
          </div>

          <div className="rounded-xl border bg-muted/20 p-3.5 flex items-start gap-3">
            <Cloud className="size-4 text-primary mt-0.5 shrink-0" />
            <div>
              <h2 className="text-xs font-bold text-foreground">
                {isTe ? 'ఆన్‌లైన్ AI & వాయిస్ ప్రాసెసింగ్' : 'Online AI & Voice Processing'}
              </h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground leading-relaxed">
                {isTe
                  ? 'ఆన్‌లైన్ AI ఫీచర్‌లను ఉపయోగించినప్పుడు, మీ వాయిస్ రికార్డింగ్‌లు ElevenLabs / Sarvam AI (స్పీచ్-టు-టెక్స్ట్ & టెక్స్ట్-టు-స్పీచ్ కోసం), అప్‌లోడ్ చేసిన రశీదు/లెడ్జర్ ఫోటోలు Google (Gemini Vision OCR కోసం), మరియు వ్యాపార డేటా Google Gemini / NVIDIA (సలహా వివరణల కోసం) కు పంపబడతాయి.'
                  : 'When online AI features are used, voice recordings are sent to ElevenLabs / Sarvam AI (speech-to-text & text-to-speech), uploaded receipt/ledger photos are sent to Google (Gemini Vision) for OCR extraction, and business data is sent to Google Gemini / NVIDIA for advisory explanations.'}
              </p>
            </div>
          </div>

          <div className="rounded-xl border bg-muted/20 p-3.5 flex items-start gap-3">
            <UserCheck className="size-4 text-primary mt-0.5 shrink-0" />
            <div>
              <h2 className="text-xs font-bold text-foreground">
                {isTe ? 'పూర్తి వినియోగదారు నియంత్రణ' : 'Full User Control'}
              </h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground leading-relaxed">
                {isTe
                  ? 'మీరు ఎప్పుడైనా సెట్టింగ్‌ల నుండి మీ రికార్డులను CSV/PDFగా ఎగుమతి చేయవచ్చు లేదా మీ సమ్మతిని ఉపసంహరించుకోవచ్చు.'
                  : 'You can export your records (CSV/PDF) or revoke this consent and clear cached data anytime from Settings.'}
              </p>
            </div>
          </div>
        </div>

        <label className="mt-5 flex items-start gap-2.5 rounded-xl border border-primary/20 bg-primary/5 p-3.5 cursor-pointer">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 size-4 accent-primary cursor-pointer"
          />
          <span className="text-xs font-medium text-foreground leading-relaxed">
            {isTe
              ? 'నా వ్యాపార ప్రొఫైల్, డిజిటల్ లాగ్‌బుక్, ఖాతా మరియు AI సలహా చరిత్రను సేవ్ చేయడానికి, అలాగే ఆన్‌లైన్ AI ఫీచర్‌లను ఉపయోగించినప్పుడు వాయిస్ రికార్డింగ్‌లను ElevenLabs / Sarvam AI కు, రశీదు/లెడ్జర్ ఫోటోలను Google (Gemini Vision) కు, మరియు వ్యాపార డేటాను Google Gemini / NVIDIA కు పంపడానికి నేను అంగీకరిస్తున్నాను.'
              : 'I understand and consent to saving my business profile, digital logbook, Khata ledger, and AI advisory history, and to sending voice recordings to ElevenLabs / Sarvam AI, uploaded receipt/ledger photos to Google (Gemini Vision), and business data to Google Gemini / NVIDIA when using online AI features.'}
          </span>
        </label>

        <div className="mt-6 flex flex-col sm:flex-row gap-2.5">
          <Button
            type="button"
            disabled={!checked}
            onClick={handleAccept}
            className="flex-1 font-semibold cursor-pointer"
          >
            <span>{isTe ? 'అంగీకరించి కొనసాగండి' : 'Accept & Continue'}</span>
            <ArrowRight className="size-4 ml-1.5" />
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={onSignOut}
            className="font-semibold cursor-pointer"
          >
            <LogOut className="size-4 mr-1.5" />
            <span>{isTe ? 'సైన్ అవుట్' : 'Sign Out'}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
