/* oxlint-disable t3code/no-untranslated-copy -- English-only fork */
// Custom (tkstang/voice): Settings → Custom T3 → Voice mode. See fork/features/voice.md.
import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { sessionKeyUrl } from "../voiceMode/keyEndpoint.logic";
import {
  DEFAULT_VOICE_SKILLS,
  useVoiceModeSettings,
  writeVoiceModeSettings,
} from "../voiceMode/voiceModeSettings";
import { VOICE_MODE_SHORTCUT_LABEL } from "../voiceMode/voiceModeShortcut.logic";
import { Button } from "../ui/button";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";

const inputStyle =
  "h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-ring";

export function VoiceModeSettingsPanel() {
  return (
    <SettingsPageContainer>
      <KeyEndpointSection />
      <SkillsSection />
    </SettingsPageContainer>
  );
}

function KeyEndpointSection() {
  const settings = useVoiceModeSettings();
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [replacing, setReplacing] = useState(false);
  const draftEndpoint = endpoint ?? settings.endpoint;
  const endpointValid = draftEndpoint.trim() === "" || sessionKeyUrl(draftEndpoint) !== undefined;
  const saveToken = () => {
    if (token.trim() === "") return;
    writeVoiceModeSettings({ token: token.trim() });
    setToken("");
    setReplacing(false);
  };
  return (
    <SettingsSection
      id="voice-mode-key-endpoint"
      title="Key endpoint"
      description={`Each voice session (${VOICE_MODE_SHORTCUT_LABEL}, or the waveform beside Home) asks this endpoint for a short-lived OpenAI key. Both values stay in this browser's storage.`}
    >
      <div className="flex flex-col gap-1.5 p-3 text-sm">
        <label htmlFor="voice-mode-endpoint">Endpoint URL</label>
        <div className="flex gap-2">
          <input
            id="voice-mode-endpoint"
            className={inputStyle}
            placeholder="https://owner.example.ts.net"
            spellCheck={false}
            value={draftEndpoint}
            onChange={(event) => setEndpoint(event.target.value)}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={endpoint === null || !endpointValid}
            onClick={() => {
              writeVoiceModeSettings({ endpoint: draftEndpoint.trim() });
              setEndpoint(null);
            }}
          >
            Save
          </Button>
        </div>
        {endpointValid ? null : (
          <p className="text-destructive text-xs">Use an http or https URL.</p>
        )}
      </div>
      <div className="flex flex-col gap-1.5 border-t p-3 text-sm">
        <label htmlFor="voice-mode-token">Voice token</label>
        {settings.hasToken && !replacing ? (
          <div className="flex items-center gap-2">
            <span className="flex-1 text-muted-foreground">A token is saved. It isn't shown.</span>
            <Button size="sm" variant="outline" onClick={() => setReplacing(true)}>
              Replace
            </Button>
            <Button size="sm" variant="ghost" onClick={() => writeVoiceModeSettings({ token: "" })}>
              Remove
            </Button>
          </div>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              saveToken();
            }}
          >
            <input
              id="voice-mode-token"
              type="password"
              autoComplete="off"
              className={inputStyle}
              placeholder="Paste the voice token"
              spellCheck={false}
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
            <Button size="sm" variant="outline" type="submit" disabled={token.trim() === ""}>
              Save
            </Button>
            {replacing ? (
              <Button size="sm" variant="ghost" type="button" onClick={() => setReplacing(false)}>
                Cancel
              </Button>
            ) : null}
          </form>
        )}
      </div>
    </SettingsSection>
  );
}

function SkillsSection() {
  const { skills } = useVoiceModeSettings();
  const [draft, setDraft] = useState("");
  const name = draft.trim().replace(/^\//, "");
  // Voice only runs plain names: providers cut trailing punctuation ("review." runs "review").
  const plain = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/i.test(name);
  const add = () => {
    if (!plain || skills.includes(name)) return;
    writeVoiceModeSettings({ skills: [...skills, name] });
    setDraft("");
  };
  return (
    <SettingsSection
      id="voice-mode-skills"
      title="Skills voice can launch"
      description="Voice starts these skills as new threads, reading the whole prompt back before anything starts."
    >
      <div className="flex flex-wrap gap-1.5 p-3">
        {skills.length === 0 ? (
          <span className="text-muted-foreground text-sm">No skills. Voice can't launch any.</span>
        ) : (
          skills.map((skill) => (
            <span
              key={skill}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-sm"
            >
              /{skill}
              <button
                type="button"
                aria-label={`Remove ${skill}`}
                className="text-muted-foreground hover:text-foreground"
                onClick={() =>
                  writeVoiceModeSettings({ skills: skills.filter((entry) => entry !== skill) })
                }
              >
                <XIcon className="size-3.5" />
              </button>
            </span>
          ))
        )}
      </div>
      <form
        className="flex gap-2 border-t p-3"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <input
          className={inputStyle}
          placeholder="Skill name, such as debrief"
          spellCheck={false}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button size="sm" variant="outline" type="submit" disabled={!plain}>
          <PlusIcon />
          Add
        </Button>
        {skills.join() === DEFAULT_VOICE_SKILLS.join() ? null : (
          <Button
            size="sm"
            variant="ghost"
            type="button"
            onClick={() => writeVoiceModeSettings({ skills: DEFAULT_VOICE_SKILLS })}
          >
            Reset
          </Button>
        )}
      </form>
    </SettingsSection>
  );
}
