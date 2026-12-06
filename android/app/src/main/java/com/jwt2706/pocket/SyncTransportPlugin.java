package com.jwt2706.pocket;

import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;

@CapacitorPlugin(name = "SyncTransport")
public class SyncTransportPlugin extends Plugin {
    private static final String TAG = "SyncTransport";
    private static final int PORT = 38152;
    private static final int MAX_FRAME_SIZE = 64 * 1024 * 1024;
    private static final int MAX_SECRET_SIZE = 128;
    private static final int CONNECT_TIMEOUT_MS = 10000;
    private static final int IO_TIMEOUT_MS = 300000;

    private final AtomicBoolean running = new AtomicBoolean(false);
    private final ExecutorService executor = Executors.newFixedThreadPool(8);
    private final ConcurrentHashMap<String, CompletableFuture<String>> pendingRequests = new ConcurrentHashMap<>();
    private volatile String pairSecret = "";
    private volatile ServerSocket serverSocket;

    @PluginMethod
    public void startListener(PluginCall call) {
        String secret = call.getString("secret");
        if (secret == null || secret.length() < 20 || secret.length() > MAX_SECRET_SIZE) {
            call.reject("A valid pairing secret is required.");
            return;
        }
        pairSecret = secret;
        if (running.get()) {
            resolveAddresses(call);
            return;
        }

        executor.execute(() -> {
            try {
                ServerSocket listener = new ServerSocket();
                listener.setReuseAddress(true);
                listener.bind(new InetSocketAddress(InetAddress.getByName("0.0.0.0"), PORT));
                serverSocket = listener;
                running.set(true);
                resolveAddresses(call);

                while (running.get()) {
                    try {
                        Socket socket = listener.accept();
                        executor.execute(() -> handleConnection(socket));
                    } catch (IOException error) {
                        if (running.get()) Log.w(TAG, "Unable to accept sync connection", error);
                    }
                }
            } catch (IOException error) {
                running.set(false);
                Log.e(TAG, "Unable to start sync listener", error);
                call.reject("Unable to start the sync listener: " + error.getMessage());
            } finally {
                ServerSocket listener = serverSocket;
                serverSocket = null;
                if (listener != null && !listener.isClosed()) {
                    try {
                        listener.close();
                    } catch (IOException error) {
                        Log.w(TAG, "Unable to close sync listener", error);
                    }
                }
            }
        });
    }

    @PluginMethod
    public void stopListener(PluginCall call) {
        running.set(false);
        ServerSocket listener = serverSocket;
        if (listener != null) {
            try {
                listener.close();
            } catch (IOException error) {
                Log.w(TAG, "Unable to close sync listener", error);
                call.reject("Unable to stop the sync listener.");
                return;
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void sendRequest(PluginCall call) {
        String address = call.getString("address");
        String secret = call.getString("secret");
        String payload = call.getString("payload");
        if (
            address == null ||
            secret == null ||
            secret.length() < 20 ||
            secret.length() > MAX_SECRET_SIZE ||
            payload == null
        ) {
            call.reject("Peer address, pairing secret, and sync payload are required.");
            return;
        }

        executor.execute(() -> {
            try (Socket socket = new Socket()) {
                InetAddress peer = InetAddress.getByName(address);
                if (!isTailscaleAddress(peer)) {
                    call.reject("The peer address is not a Tailscale IPv4 address.");
                    return;
                }
                socket.connect(new InetSocketAddress(peer, PORT), CONNECT_TIMEOUT_MS);
                socket.setSoTimeout(IO_TIMEOUT_MS);
                DataOutputStream output = new DataOutputStream(socket.getOutputStream());
                DataInputStream input = new DataInputStream(socket.getInputStream());
                writeFrame(output, secret);
                writeFrame(output, payload);
                JSObject result = new JSObject();
                result.put("response", readFrame(input, MAX_FRAME_SIZE));
                call.resolve(result);
            } catch (Exception error) {
                Log.w(TAG, "Unable to sync with peer", error);
                call.reject("Unable to sync with peer: " + error.getMessage());
            }
        });
    }

    @PluginMethod
    public void respond(PluginCall call) {
        String requestId = call.getString("requestId");
        String response = call.getString("response");
        if (requestId == null || response == null) {
            call.reject("Request ID and response are required.");
            return;
        }

        CompletableFuture<String> future = pendingRequests.remove(requestId);
        if (future == null) {
            call.reject("Sync request has expired.");
            return;
        }
        if (!future.complete(response)) {
            call.reject("Sync connection is no longer available.");
            return;
        }
        call.resolve();
    }

    private void resolveAddresses(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("addresses", new JSONArray(getTailscaleAddresses()));
            call.resolve(result);
        } catch (Exception error) {
            Log.e(TAG, "Unable to inspect network interfaces", error);
            call.reject("Unable to inspect network interfaces: " + error.getMessage());
        }
    }

    private void handleConnection(Socket socket) {
        String requestId = null;
        try (socket) {
            DataInputStream input = new DataInputStream(socket.getInputStream());
            DataOutputStream output = new DataOutputStream(socket.getOutputStream());
            try {
                socket.setSoTimeout(IO_TIMEOUT_MS);
                InetAddress remote = socket.getInetAddress();
                if (!isTailscaleAddress(remote)) {
                    throw new IOException("Sync connections are only accepted from Tailscale addresses.");
                }

                String receivedSecret = readFrame(input, MAX_SECRET_SIZE);
                if (!MessageDigest.isEqual(
                    receivedSecret.getBytes(StandardCharsets.UTF_8),
                    pairSecret.getBytes(StandardCharsets.UTF_8)
                )) {
                    throw new IOException("Invalid pairing secret.");
                }

                String payload = readFrame(input, MAX_FRAME_SIZE);
                requestId = UUID.randomUUID().toString();
                CompletableFuture<String> response = new CompletableFuture<>();
                pendingRequests.put(requestId, response);

                JSObject event = new JSObject();
                event.put("requestId", requestId);
                event.put("remoteAddress", remote.getHostAddress());
                event.put("payload", payload);
                notifyListeners("syncRequest", event);

                writeFrame(output, response.get(IO_TIMEOUT_MS, TimeUnit.MILLISECONDS));
            } catch (Exception error) {
                Log.w(TAG, "Sync request failed", error);
                JSObject response = new JSObject();
                response.put("error", error.getMessage() == null ? "Sync request failed." : error.getMessage());
                try {
                    writeFrame(output, response.toString());
                } catch (IOException writeError) {
                    Log.d(TAG, "Unable to return sync request error", writeError);
                }
            }
        } catch (Exception error) {
            Log.w(TAG, "Unable to handle sync connection", error);
        } finally {
            if (requestId != null) pendingRequests.remove(requestId);
        }
    }

    private static void writeFrame(DataOutputStream output, String value) throws IOException {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_FRAME_SIZE) throw new IOException("Sync frame exceeds the size limit.");
        output.writeInt(bytes.length);
        output.write(bytes);
        output.flush();
    }

    private static String readFrame(DataInputStream input, int maxSize) throws IOException {
        int length = input.readInt();
        if (length < 0 || length > maxSize) throw new IOException("Sync frame exceeds the size limit.");
        byte[] bytes = new byte[length];
        input.readFully(bytes);
        return new String(bytes, StandardCharsets.UTF_8);
    }

    private static boolean isTailscaleAddress(InetAddress address) {
        if (!(address instanceof Inet4Address)) return false;
        byte[] octets = address.getAddress();
        int secondOctet = octets[1] & 0xff;
        return (octets[0] & 0xff) == 100 && secondOctet >= 64 && secondOctet <= 127;
    }

    private static List<String> getTailscaleAddresses() throws IOException {
        List<String> addresses = new ArrayList<>();
        for (NetworkInterface networkInterface : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            if (!networkInterface.isUp()) continue;
            for (InetAddress address : Collections.list(networkInterface.getInetAddresses())) {
                if (isTailscaleAddress(address)) addresses.add(address.getHostAddress());
            }
        }
        return addresses;
    }

    @Override
    protected void handleOnDestroy() {
        running.set(false);
        ServerSocket listener = serverSocket;
        if (listener != null) {
            try {
                listener.close();
            } catch (IOException error) {
                Log.w(TAG, "Unable to close sync listener", error);
            }
        }
        executor.shutdownNow();
        super.handleOnDestroy();
    }
}
