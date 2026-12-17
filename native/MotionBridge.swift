import Cocoa
import CoreMotion

final class MotionApp: NSObject, NSApplicationDelegate, CMHeadphoneMotionManagerDelegate {
    let manager = CMHeadphoneMotionManager()
    var window: NSWindow!
    var label: NSTextField!
    var timer: Timer?
    var lastMotion = 0.0
    var lastSent = 0.0
    var failures = 0
    var pending = 0
    var endpoint: URL!
    var token = ""
    var activity: NSObjectProtocol?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let args = CommandLine.arguments
        guard args.count == 3, let url = URL(string: args[1]), url.host == "127.0.0.1" else {
            NSApp.terminate(nil); return
        }
        endpoint = url; token = args[2]
        // Con el navegador en pantalla completa esta ventana queda tapada: sin esto, App Nap frena las muestras.
        activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical], reason: "Seguimiento de la cabeza en vivo")
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 430, height: 180), styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
        window.title = "Air Prix Motion · AirPods"
        window.center()
        label = NSTextField(wrappingLabelWithString: "Conectá tus AirPods a esta Mac.\nAceptá el permiso de movimiento si macOS lo solicita.")
        label.frame = NSRect(x: 24, y: 45, width: 382, height: 108)
        label.font = .systemFont(ofSize: 16)
        window.contentView?.addSubview(label)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        manager.delegate = self
        manager.startConnectionStatusUpdates()
        beginMotion()
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.heartbeat() }
    }

    func beginMotion() {
        guard !manager.isDeviceMotionActive else { return }
        manager.startDeviceMotionUpdates(to: .main) { [weak self] motion, error in
            guard let self = self else { return }
            if let error = error {
                self.send(["type": "status", "state": "error", "message": error.localizedDescription])
                self.label.stringValue = error.localizedDescription
                return
            }
            guard let m = motion else { return }
            let now = ProcessInfo.processInfo.systemUptime
            self.lastMotion = now
            guard now - self.lastSent >= 0.014 else { return }
            self.lastSent = now
            let a = m.userAcceleration
            let side = m.sensorLocation == .headphoneLeft ? "left" : m.sensorLocation == .headphoneRight ? "right" : "unknown"
            self.label.stringValue = "Recibiendo movimiento · \(side == "left" ? "izquierdo" : side == "right" ? "derecho" : "AirPod")\n\nVolvé al juego. Cerrá esta ventana para detener el sensor."
            self.send(["type": "motion", "timestamp": m.timestamp, "x": a.x, "y": a.y, "z": a.z, "side": side,
                       "pitch": m.attitude.pitch, "roll": m.attitude.roll, "yaw": m.attitude.yaw])
        }
    }

    func heartbeat() {
        let authorization = CMHeadphoneMotionManager.authorizationStatus()
        let denied = authorization == .denied || authorization == .restricted
        let active = ProcessInfo.processInfo.systemUptime - lastMotion < 1.5
        let state = denied ? "denied" : active ? "streaming" : "waiting"
        if denied {
            label.stringValue = "Permiso de movimiento desactivado.\nHabilitá Air Prix Motion en Ajustes del Sistema → Privacidad y seguridad → Movimiento y fitness."
        } else if !active {
            label.stringValue = "Esperando movimiento.\nConectá los AirPods a esta Mac y ponételos."
            if manager.isDeviceMotionAvailable { beginMotion() }
        }
        send(["type": "status", "state": state])
    }

    func headphoneMotionManagerDidConnect(_ manager: CMHeadphoneMotionManager) { beginMotion() }
    func headphoneMotionManagerDidDisconnect(_ manager: CMHeadphoneMotionManager) {
        manager.stopDeviceMotionUpdates()
        lastMotion = 0
        send(["type": "status", "state": "waiting"])
    }

    func send(_ payload: [String: Any]) {
        // Bound the queue if the local server stops accepting requests.
        guard pending < 4, let body = try? JSONSerialization.data(withJSONObject: payload) else { return }
        pending += 1
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.timeoutInterval = 2
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.httpBody = body
        URLSession.shared.dataTask(with: request) { _, response, error in
            DispatchQueue.main.async {
                self.pending -= 1
                self.failures = (error != nil || (response as? HTTPURLResponse)?.statusCode != 204) ? self.failures + 1 : 0
                if self.failures > 8 { NSApp.terminate(nil) }
            }
        }.resume()
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        timer?.invalidate()
        manager.stopDeviceMotionUpdates()
        manager.stopConnectionStatusUpdates()
    }
}

let app = NSApplication.shared
let delegate = MotionApp()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
