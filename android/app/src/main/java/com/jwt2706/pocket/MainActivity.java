package com.jwt2706.pocket;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(AndroidSpeechRecognitionPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
