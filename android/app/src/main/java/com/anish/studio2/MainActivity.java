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
import android.webkit.PermissionRequest;
import androidx.activity.EdgeToEdge;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {

    private static final int REQ_MEDIA_PERMISSIONS = 1001;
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
        configureWebViewPermissions();
        ensureMediaPermissions();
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

    private void configureWebViewPermissions() {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        this.bridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                lockMediaAudioRouting();
                List<String> grantedResources = new ArrayList<>();
                boolean hasAudioPerm = ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED;
                boolean hasCameraPerm = ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA)
                        == PackageManager.PERMISSION_GRANTED;

                for (String res : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res) && hasAudioPerm) {
                        grantedResources.add(res);
                    } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) && hasCameraPerm) {
                        grantedResources.add(res);
                    }
                }

                if (grantedResources.size() == request.getResources().length && !grantedResources.isEmpty()) {
                    runOnUiThread(() -> request.grant(grantedResources.toArray(new String[0])));
                    return;
                }
                super.onPermissionRequest(request);
            }
        });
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

    private void ensureMediaPermissions() {
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(
                    this,
                    needed.toArray(new String[0]),
                    REQ_MEDIA_PERMISSIONS
            );
        }
    }
}
