package com.jwt2706.pocket;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;

@CapacitorPlugin(
    name = "AndroidSpeechRecognition",
    permissions = { @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone") }
)
public class AndroidSpeechRecognitionPlugin extends Plugin {
    private static final String TAG = "AndroidSpeechRecognition";
    private SpeechRecognizer recognizer;

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", isOnDeviceRecognitionAvailable());
        call.resolve(result);
    }

    @PluginMethod
    public void requestMicrophonePermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            call.resolve();
            return;
        }
        requestPermissionForAlias("microphone", call, "resolveMicrophonePermission");
    }

    @PermissionCallback
    private void resolveMicrophonePermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            call.resolve();
        } else {
            call.reject("Microphone permission was denied.");
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            call.reject("Microphone permission is required.");
            return;
        }
        startRecognition(call);
    }

    private void startRecognition(PluginCall call) {
        if (!isOnDeviceRecognitionAvailable()) {
            call.reject("On-device speech recognition is not available on this device.");
            return;
        }
        if (recognizer != null) {
            call.reject("Speech recognition is already running.");
            return;
        }

        String language = call.getString("language");
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        if (language != null && !language.isEmpty()) {
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
        }
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);

        try {
            recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(getContext());
            recognizer.setRecognitionListener(new RecognitionListener() {
                @Override
                public void onReadyForSpeech(Bundle params) {}

                @Override
                public void onBeginningOfSpeech() {}

                @Override
                public void onRmsChanged(float rmsdB) {}

                @Override
                public void onBufferReceived(byte[] buffer) {}

                @Override
                public void onEndOfSpeech() {}

                @Override
                public void onError(int error) {
                    Log.w(TAG, "Speech recognition failed with error code " + error);
                    JSObject event = new JSObject();
                    event.put("code", error);
                    notifyListeners("recognitionError", event);
                    finishRecognition();
                }

                @Override
                public void onResults(Bundle results) {
                    sendTranscript(results, true);
                    finishRecognition();
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    sendTranscript(partialResults, false);
                }

                @Override
                public void onEvent(int eventType, Bundle params) {}
            });
            recognizer.startListening(intent);
            call.resolve();
        } catch (RuntimeException error) {
            finishRecognition();
            Log.e(TAG, "Unable to start on-device speech recognition", error);
            call.reject("Unable to start on-device speech recognition.");
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (recognizer == null) {
            call.resolve();
            return;
        }
        try {
            recognizer.stopListening();
            call.resolve();
        } catch (RuntimeException error) {
            Log.e(TAG, "Unable to stop on-device speech recognition", error);
            call.reject("Unable to stop on-device speech recognition.");
        }
    }

    private boolean isOnDeviceRecognitionAvailable() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            && SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext());
    }

    private void sendTranscript(Bundle results, boolean isFinal) {
        ArrayList<String> transcripts = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (transcripts == null || transcripts.isEmpty()) return;
        JSObject event = new JSObject();
        event.put("transcript", transcripts.get(0));
        event.put("isFinal", isFinal);
        notifyListeners("recognitionResult", event);
    }

    private void finishRecognition() {
        if (recognizer != null) {
            recognizer.destroy();
            recognizer = null;
        }
        notifyListeners("recognitionEnd", new JSObject());
    }

    @Override
    protected void handleOnDestroy() {
        finishRecognition();
        super.handleOnDestroy();
    }
}
