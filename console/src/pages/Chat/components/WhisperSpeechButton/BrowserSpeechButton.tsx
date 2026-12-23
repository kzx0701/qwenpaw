import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { IconButton } from "@agentscope-ai/design";
import { Mic as SparkMicLine } from "lucide-react";
import { Tooltip } from "antd";
import { useTranslation } from "react-i18next";
import { RecordingIcon, type WhisperSpeechButtonRef } from "./index";

interface BrowserSpeechRecognitionEvent {
  results?: ArrayLike<ArrayLike<{ transcript?: string }>>;
}

interface BrowserSpeechRecognition {
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

interface BrowserSpeechButtonProps {
  className?: string;
  disabled?: boolean;
  onTranscription: (text: string) => void;
}

const BrowserSpeechButton = forwardRef<
  WhisperSpeechButtonRef,
  BrowserSpeechButtonProps
>(({ className, disabled, onTranscription }, ref) => {
  const { t } = useTranslation();
  const [recording, setRecording] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const recordingRef = useRef(false);
  const onTranscriptionRef = useRef(onTranscription);
  onTranscriptionRef.current = onTranscription;

  useEffect(() => {
    if (typeof navigator === "undefined" || !("permissions" in navigator)) {
      return;
    }
    let statusRef: PermissionStatus | null = null;
    let active = true;
    navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((permissionStatus) => {
        if (!active) return;
        statusRef = permissionStatus;
        setPermissionDenied(permissionStatus.state === "denied");
        permissionStatus.onchange = () => {
          setPermissionDenied(permissionStatus.state === "denied");
        };
      })
      .catch(() => {});
    return () => {
      active = false;
      if (statusRef) statusRef.onchange = null;
    };
  }, []);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore cleanup errors when speech recognition is not active.
      }
    };
  }, []);

  const SpeechRecognitionCtor = getSpeechRecognitionCtor();
  const speechUnavailable = !SpeechRecognitionCtor || permissionDenied;

  const toggleRecording = useCallback(() => {
    if (disabled || speechUnavailable || !SpeechRecognitionCtor) return;
    if (!recognitionRef.current) {
      const recognition = new SpeechRecognitionCtor();
      recognition.onstart = () => {
        recordingRef.current = true;
        setRecording(true);
      };
      recognition.onend = () => {
        recordingRef.current = false;
        setRecording(false);
      };
      recognition.onerror = () => {
        recordingRef.current = false;
        setRecording(false);
      };
      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          onTranscriptionRef.current(transcript);
        }
      };
      recognitionRef.current = recognition;
    }
    try {
      if (recordingRef.current) {
        recognitionRef.current.stop();
      } else {
        recognitionRef.current.start();
      }
    } catch {
      recordingRef.current = false;
      setRecording(false);
    }
  }, [SpeechRecognitionCtor, disabled, speechUnavailable]);

  useImperativeHandle(
    ref,
    () => ({
      toggleRecording,
      isRecording: () => recordingRef.current,
      isLoading: () => false,
    }),
    [toggleRecording],
  );

  const accessibleLabel = recording
    ? t("chat.speech.stopRecording")
    : t("chat.speech.startRecording");

  return (
    <Tooltip title={accessibleLabel} mouseEnterDelay={0.5}>
      <IconButton
        className={className}
        aria-label={accessibleLabel}
        data-recording={recording ? "true" : undefined}
        bordered={false}
        icon={recording ? <RecordingIcon /> : <SparkMicLine size="1em" />}
        onClick={toggleRecording}
        disabled={disabled || speechUnavailable}
        style={{
          color: recording ? "var(--app-accent-text)" : undefined,
        }}
      />
    </Tooltip>
  );
});

BrowserSpeechButton.displayName = "BrowserSpeechButton";

export default BrowserSpeechButton;
