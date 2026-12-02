package com.anish.studio2;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final int REQ_RECORD_AUDIO = 1001;
    private boolean routeReceiverRegistered = false;

    private final BroadcastReceiver audioRouteReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null) return;
            String action = intent.getAction();
            if (AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED.equals(action)
                    || Intent.ACTION_HEADSET_PLUG.equals(action)) {
                lockMediaAudioRouting();
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        registerAudioRouteReceiver();
        lockMediaAudioRouting();
        ensureMicPermission();
    }

    @Override
    public void onResume() {
        super.onResume();
        lockMediaAudioRouting();
    }

    @Override
    public void onDestroy() {
        if (routeReceiverRegistered) {
            try {
                unregisterReceiver(audioRouteReceiver);
            } catch (IllegalArgumentException ignored) {
            }
            routeReceiverRegistered = false;
        }
        super.onDestroy();
    }

    private void registerAudioRouteReceiver() {
        if (routeReceiverRegistered) return;
        IntentFilter filter = new IntentFilter();
        filter.addAction(AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED);
        filter.addAction(Intent.ACTION_HEADSET_PLUG);
        ContextCompat.registerReceiver(this, audioRouteReceiver, filter, ContextCompat.RECEIVER_EXPORTED);
        routeReceiverRegistered = true;
    }

    /** Keep Android Bluetooth/wired routing in HD A2DP media mode instead of 8/16 kHz SCO voice call mode. */
    private void lockMediaAudioRouting() {
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        AudioManager audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audioManager != null) {
            audioManager.setMode(AudioManager.MODE_NORMAL);
            audioManager.stopBluetoothSco();
            audioManager.setBluetoothScoOn(false);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                audioManager.clearCommunicationDevice();
            }
        }
    }

    private void ensureMicPermission() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(
                    this,
                    new String[] { Manifest.permission.RECORD_AUDIO },
                    REQ_RECORD_AUDIO
            );
        }
    }
}
