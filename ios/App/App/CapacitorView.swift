import SwiftUI
import Capacitor

/// 웹 화면이 처음 그려지기 전에 검은 바탕이 보이지 않게, 앱 배경색(index.html 의 --bg, 라이트 · 다크)을 깔아 둠
final class MainViewController: CAPBridgeViewController {
    private let appBackground = UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0x14 / 255, green: 0x13 / 255, blue: 0x1B / 255, alpha: 1)
            : UIColor(red: 0xF6 / 255, green: 0xF6 / 255, blue: 0xFA / 255, alpha: 1)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = appBackground
        webView?.isOpaque = false
        webView?.backgroundColor = appBackground
        webView?.scrollView.backgroundColor = appBackground
    }
}

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        MainViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
