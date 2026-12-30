import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, RefreshCw, Sparkles } from "lucide-react";
import {
  MAX_AUTO_VOICE_DURATION_SECONDS,
  voiceModelIdProblem,
  type UpdateVoiceTranscriptionSettingsRequest,
  type VoiceTranscriptionLanguageMode,
  type VoiceTranscriptionModelOption
} from "@jittle-lamp/shared";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import { SimpleSelect } from "../../components/ui/select";
import { Skeleton } from "../../components/ui/skeleton";
import { testAdminApi } from "../../test-cases/admin-api";
import {
  testAdminKeys,
  useActiveOrgId,
  useTestAdminMutation,
  useTokenGetter,
  useVoiceTranscriptionModels,
  useVoiceTranscriptionSettings
} from "../../test-cases/admin-queries";
import { AdminCard, ErrorNote, Toggle, pressable } from "../../test-cases/admin-ui";
import { useToast } from "../../toast";
import { BudgetMeter } from "./model-accounts";
import { useQueryClient } from "@tanstack/react-query";

// Settings → AI model → Voice transcription (OpenAI BYOK, reactive model selection, auto-triggered
// only on voice recordings strictly under 5 minutes).

const CUSTOM_MODEL_OPTION = "__custom__";
const EMPTY_MODELS: readonly VoiceTranscriptionModelOption[] = [];

type FormState = {
  enabled: boolean;
  autoTranscribe: boolean;
  modelChoice: string;
  customModel: string;
  languageMode: VoiceTranscriptionLanguageMode;
  maxAutoDurationSeconds: string;
  dailyBudgetUsd: string;
  monthlyBudgetUsd: string;
  dailyMaxJobs: string;
};

const emptyForm: FormState = {
  enabled: false,
  autoTranscribe: true,
  modelChoice: "auto",
  customModel: "",
  languageMode: "en-vi",
  maxAutoDurationSeconds: String(MAX_AUTO_VOICE_DURATION_SECONDS),
  dailyBudgetUsd: "1",
  monthlyBudgetUsd: "10",
  dailyMaxJobs: "50"
};

const LANGUAGE_MODE_OPTIONS: Array<{ value: VoiceTranscriptionLanguageMode; label: string }> = [
  { value: "en-vi", label: "English + Vietnamese (bilingual)" },
  { value: "auto", label: "Auto-detect any language" },
  { value: "vi", label: "Vietnamese (keep English terms)" },
  { value: "en", label: "English" }
];

function parseOptionalNumber(raw: string): { value: number | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null };
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return { value: null, error: "Enter a non-negative number, or leave blank." };
  return { value: num };
}

function parseOptionalPositiveInt(raw: string): { value: number | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null };
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 1) return { value: null, error: "Enter a whole number of 1 or more, or leave blank." };
  return { value: num };
}

export function VoiceTranscriptionCard(props: { canManage: boolean }): React.JSX.Element {
  const toast = useToast();
  const orgId = useActiveOrgId();
  const getToken = useTokenGetter();
  const queryClient = useQueryClient();
  const settings = useVoiceTranscriptionSettings();
  const models = useVoiceTranscriptionModels();
  const [form, setForm] = useState<FormState>(emptyForm);
  const [refreshing, setRefreshing] = useState(false);

  const catalogModels = models.data?.models ?? EMPTY_MODELS;
  const catalogIds = useMemo(() => new Set(catalogModels.map((entry) => entry.id)), [catalogModels]);

  useEffect(() => {
    const data = settings.data;
    if (!data) return;
    const isKnown = data.model === "auto" || catalogIds.has(data.model);
    setForm({
      enabled: data.enabled,
      autoTranscribe: data.autoTranscribe,
      modelChoice: isKnown ? data.model : CUSTOM_MODEL_OPTION,
      customModel: isKnown ? "" : data.model,
      languageMode: data.languageMode,
      maxAutoDurationSeconds: String(data.maxAutoDurationSeconds),
      dailyBudgetUsd: data.dailyBudgetUsd === null ? "" : String(data.dailyBudgetUsd),
      monthlyBudgetUsd: data.monthlyBudgetUsd === null ? "" : String(data.monthlyBudgetUsd),
      dailyMaxJobs: data.dailyMaxJobs === null ? "" : String(data.dailyMaxJobs)
    });
  }, [settings.data, catalogIds]);

  const save = useTestAdminMutation(
    (tokenGetter, body: UpdateVoiceTranscriptionSettingsRequest) =>
      testAdminApi.updateVoiceTranscriptionSettings(tokenGetter, body),
    [testAdminKeys.voiceSettings, testAdminKeys.voiceModels]
  );

  const update = (patch: Partial<FormState>) => setForm((current) => ({ ...current, ...patch }));

  const effectiveModel = form.modelChoice === CUSTOM_MODEL_OPTION ? form.customModel.trim() : form.modelChoice;
  const modelError = voiceModelIdProblem(effectiveModel) ?? undefined;
  const maxDurationNumber = Number(form.maxAutoDurationSeconds.trim());
  const durationError =
    !Number.isInteger(maxDurationNumber) || maxDurationNumber < 10 || maxDurationNumber > MAX_AUTO_VOICE_DURATION_SECONDS
      ? `Enter 10 to ${MAX_AUTO_VOICE_DURATION_SECONDS} seconds (max 5 minutes).`
      : undefined;
  const dailyBudget = parseOptionalNumber(form.dailyBudgetUsd);
  const monthlyBudget = parseOptionalNumber(form.monthlyBudgetUsd);
  const dailyMaxJobs = parseOptionalPositiveInt(form.dailyMaxJobs);
  const hasErrors = Boolean(modelError || durationError || dailyBudget.error || monthlyBudget.error || dailyMaxJobs.error);

  const selectedModelMeta = useMemo(() => {
    if (effectiveModel === "auto") {
      return catalogModels.find((entry) => entry.recommended) ?? catalogModels[0] ?? null;
    }
    return catalogModels.find((entry) => entry.id === effectiveModel) ?? null;
  }, [catalogModels, effectiveModel]);

  const modelOptions = useMemo(() => {
    const recommendedShort = models.data?.recommendedModelId.replace(/^openai\//, "") ?? "gpt-4o-mini-transcribe";
    return [
      {
        value: "auto",
        label: `Auto (reactive — currently ${recommendedShort})`
      },
      ...catalogModels.map((entry) => ({
        value: entry.id,
        label: `${entry.label} (${entry.modelId} · ~$${entry.estimatedUsdPerMinute.toFixed(4)}/min)`
      })),
      { value: CUSTOM_MODEL_OPTION, label: "Custom OpenAI transcription model id…" }
    ];
  }, [catalogModels, models.data?.recommendedModelId]);

  const refreshModels = async (): Promise<void> => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const fresh = await testAdminApi.listVoiceTranscriptionModels(getToken, true);
      queryClient.setQueryData(testAdminKeys.voiceModels(orgId), fresh);
      toast.success(
        fresh.source === "live"
          ? `Found ${fresh.models.length} live OpenAI transcription models`
          : "Using default OpenAI model catalog"
      );
    } catch (error) {
      toast.error("Could not refresh models", error instanceof Error ? error.message : undefined);
    } finally {
      setRefreshing(false);
    }
  };

  const submit = async (): Promise<void> => {
    if (hasErrors) return;
    await save.mutateAsync({
      enabled: form.enabled,
      autoTranscribe: form.autoTranscribe,
      provider: "openai",
      model: effectiveModel,
      languageMode: form.languageMode,
      maxAutoDurationSeconds: maxDurationNumber,
      dailyBudgetUsd: dailyBudget.value,
      monthlyBudgetUsd: monthlyBudget.value,
      dailyMaxJobs: dailyMaxJobs.value
    });
    toast.success("Voice transcription settings saved");
  };

  const data = settings.data;
  const needsOpenAiAccount = form.enabled && data && data.accountStatus.usable === 0;

  return (
    <AdminCard
      title="Voice transcription (OpenAI BYOK)"
      description="Lazily improves voice transcripts on the server using this organisation's OpenAI account(s) above — great for mixed English and Vietnamese. Runs only when a recording includes voice and is under 5 minutes. Longer recordings can still be transcribed on-device with Whisper Small in the viewer."
      actions={
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={refreshing || models.isFetching}
          onClick={() => void refreshModels()}
        >
          <RefreshCw className={refreshing ? "animate-spin" : undefined} aria-hidden />
          Refresh models
        </Button>
      }
    >
      {settings.isPending ? (
        <Skeleton className="h-44" />
      ) : (
        <form
          className="grid gap-5"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <ErrorNote error={settings.error ?? models.error ?? save.error} />

          {needsOpenAiAccount ? (
            <p
              className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground"
              role="status"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              {data.accountStatus.configured
                ? "Every OpenAI account above is disabled, paused or over budget. Voice transcription will wait until one is usable."
                : "Add an OpenAI account in the Accounts section above to activate server-side voice transcription."}
            </p>
          ) : null}

          <fieldset disabled={!props.canManage} className="grid gap-5">
            <div className="grid gap-3 rounded-md border border-border p-3.5">
              <div className="grid gap-1">
                <Toggle
                  checked={form.enabled}
                  disabled={!props.canManage}
                  label="Enable server-side OpenAI transcription"
                  onChange={(enabled) => update({ enabled })}
                />
                <p className="pl-6 text-xs text-muted-foreground">
                  Uploads voice audio to OpenAI using your BYOK key when triggered. Recordings without voice are never sent.
                </p>
              </div>

              <div className="grid gap-1 border-t border-border pt-3">
                <Toggle
                  checked={form.autoTranscribe}
                  disabled={!props.canManage || !form.enabled}
                  label="Auto-transcribe on upload (< 5 minutes)"
                  onChange={(autoTranscribe) => update({ autoTranscribe })}
                />
                <p className="pl-6 text-xs text-muted-foreground">
                  Automatically runs lazily after upload ONLY when the recording includes voice and is under the duration limit below.
                </p>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label="Transcription model"
                hint={
                  models.data?.source === "live"
                    ? "Discovered live from this organisation's OpenAI key. Auto picks the top model and fails over if unavailable."
                    : "Reactive catalog updates automatically once an OpenAI account is added above."
                }
                error={modelError}
              >
                <SimpleSelect
                  ariaLabel="Transcription model"
                  value={form.modelChoice}
                  disabled={!props.canManage}
                  onValueChange={(value) => update({ modelChoice: value })}
                  options={modelOptions}
                />
                {form.modelChoice === CUSTOM_MODEL_OPTION ? (
                  <Input
                    className="mt-2 font-mono"
                    placeholder="openai/gpt-4o-mini-transcribe"
                    value={form.customModel}
                    onChange={(event) => update({ customModel: event.target.value })}
                  />
                ) : null}
                {selectedModelMeta ? (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <Badge variant={models.data?.source === "live" ? "success" : "outline"}>
                      <Sparkles className="mr-1 size-3" aria-hidden />
                      {models.data?.source === "live" ? "Live on key" : "Default catalog"}
                    </Badge>
                    <Badge variant="outline">
                      {selectedModelMeta.timestamps === "native" ? "Native timestamps" : "Silence-chunked timestamps"}
                    </Badge>
                    <span>{selectedModelMeta.description}</span>
                  </div>
                ) : null}
              </Field>

              <Field
                label="Language mode"
                hint="EN + VI omits a single forced language so OpenAI preserves mixed English and Vietnamese verbatim."
              >
                <SimpleSelect
                  ariaLabel="Language mode"
                  value={form.languageMode}
                  disabled={!props.canManage}
                  onValueChange={(value) => update({ languageMode: value as VoiceTranscriptionLanguageMode })}
                  options={LANGUAGE_MODE_OPTIONS}
                />
              </Field>
            </div>

            <div className="grid gap-4 md:grid-cols-4">
              <Field
                label="Max duration (sec)"
                htmlFor="voice-max-duration"
                hint="Capped at 300s (5 min)"
                error={durationError}
              >
                <Input
                  id="voice-max-duration"
                  type="number"
                  min={10}
                  max={MAX_AUTO_VOICE_DURATION_SECONDS}
                  value={form.maxAutoDurationSeconds}
                  onChange={(event) => update({ maxAutoDurationSeconds: event.target.value })}
                />
              </Field>
              <Field label="Daily cap (USD)" htmlFor="voice-daily-budget" error={dailyBudget.error}>
                <Input
                  id="voice-daily-budget"
                  type="number"
                  step="0.1"
                  min={0}
                  placeholder="No limit"
                  value={form.dailyBudgetUsd}
                  onChange={(event) => update({ dailyBudgetUsd: event.target.value })}
                />
              </Field>
              <Field label="Monthly cap (USD)" htmlFor="voice-monthly-budget" error={monthlyBudget.error}>
                <Input
                  id="voice-monthly-budget"
                  type="number"
                  step="1"
                  min={0}
                  placeholder="No limit"
                  value={form.monthlyBudgetUsd}
                  onChange={(event) => update({ monthlyBudgetUsd: event.target.value })}
                />
              </Field>
              <Field label="Daily max jobs" htmlFor="voice-daily-jobs" error={dailyMaxJobs.error}>
                <Input
                  id="voice-daily-jobs"
                  type="number"
                  min={1}
                  placeholder="No limit"
                  value={form.dailyMaxJobs}
                  onChange={(event) => update({ dailyMaxJobs: event.target.value })}
                />
              </Field>
            </div>
          </fieldset>

          {data ? (
            <div className="grid gap-4 rounded-md border border-border bg-muted/30 p-3.5 md:grid-cols-3">
              <BudgetMeter label="Voice today" spentUsd={data.usage.todayUsd} budgetUsd={data.dailyBudgetUsd} />
              <BudgetMeter label="Voice this month" spentUsd={data.usage.monthUsd} budgetUsd={data.monthlyBudgetUsd} />
              <div className="grid gap-1 text-xs">
                <span className="text-muted-foreground">Activity</span>
                <span className="font-medium tabular-nums text-foreground">
                  {data.usage.todayJobs}
                  {data.dailyMaxJobs !== null ? ` / ${data.dailyMaxJobs}` : ""} jobs today · {data.usage.monthMinutes.toFixed(1)} min this month
                </span>
              </div>
            </div>
          ) : null}

          {models.data?.warning ? (
            <p className="text-xs text-muted-foreground" role="status">
              Model refresh note: {models.data.warning}
            </p>
          ) : null}

          {props.canManage ? (
            <div className="flex justify-end">
              <Button type="submit" className={pressable} disabled={save.isPending || hasErrors}>
                {save.isPending ? "Saving…" : "Save voice transcription"}
              </Button>
            </div>
          ) : null}
        </form>
      )}
    </AdminCard>
  );
}
