import RipeCheckCore
import SwiftUI

/// Square reticle per the Skin & Flesh UI specification, with smooth on-device Vision auto-tracking:
/// - Default centred side: `0.62 * min(width, height)`
/// - Smoothly tracks & snaps onto the foreground avocado when `trackedRect` is supplied
/// - Continuous corner radius: `28pt` (scales proportionally for compact tracked boxes)
/// - `38%` black scrim outside the square
/// - `1pt` white `25%` inner ring
/// - Four corner brackets (`48pt` arms, `5pt` stroke) animating white -> `flesh` (`#D7E893`) on lock (300ms)
struct ReticleOverlayView: View {
    let reticleFraction: CGFloat
    let isLocked: Bool
    let focusPoint: CGPoint?
    var trackedRect: ViewportRect? = nil
    var isTrackingSubject: Bool = false

    private func resolvedRect(in size: CGSize) -> CGRect {
        let defaultSide = min(size.width, size.height) * reticleFraction
        let defaultOrigin = CGPoint(
            x: (size.width - defaultSide) / 2,
            y: (size.height - defaultSide) / 2
        )
        guard let trackedRect,
              trackedRect.width.isFinite, trackedRect.height.isFinite,
              trackedRect.x.isFinite, trackedRect.y.isFinite,
              trackedRect.width >= 64, trackedRect.height >= 64,
              size.width > 0, size.height > 0 else {
            return CGRect(origin: defaultOrigin, size: CGSize(width: defaultSide, height: defaultSide))
        }

        let maxAllowedSide = min(size.width, size.height) * 0.90
        let minAllowedSide = min(size.width, size.height) * 0.30
        let side = min(max(CGFloat(min(trackedRect.width, trackedRect.height)), minAllowedSide), maxAllowedSide)
        let centerX = CGFloat(trackedRect.x + trackedRect.width * 0.5)
        let centerY = CGFloat(trackedRect.y + trackedRect.height * 0.5)
        let margin: CGFloat = 12
        let clampedX = min(max(centerX - side * 0.5, margin), max(margin, size.width - side - margin))
        let clampedY = min(max(centerY - side * 0.5, margin), max(margin, size.height - side - margin))
        return CGRect(x: clampedX, y: clampedY, width: side, height: side)
    }

    var body: some View {
        GeometryReader { geo in
            let rect = resolvedRect(in: geo.size)
            let side = rect.width
            let cornerRadius: CGFloat = min(RipeCheckTheme.radiusSheet, side * 0.22)
            let armLength: CGFloat = min(48, side * 0.28)
            let bracketColor: Color = (isLocked || isTrackingSubject) ? RipeCheckTheme.flesh : .white

            ZStack {
                // 38% black scrim outside the rounded square
                Path { path in
                    path.addRect(CGRect(origin: .zero, size: geo.size))
                    path.addRoundedRect(
                        in: rect,
                        cornerSize: CGSize(width: cornerRadius, height: cornerRadius)
                    )
                }
                .fill(Color.black.opacity(0.38), style: FillStyle(eoFill: true))

                // 1pt white 25% ring + four corner brackets (5pt stroke)
                ZStack {
                    RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                        .strokeBorder(
                            isTrackingSubject ? RipeCheckTheme.flesh.opacity(0.45) : Color.white.opacity(0.25),
                            lineWidth: 1
                        )

                    ReticleCorners(cornerRadius: cornerRadius, armLength: armLength)
                        .stroke(bracketColor, style: StrokeStyle(lineWidth: 5, lineCap: .round))
                }
                .frame(width: rect.width, height: rect.height)
                .position(x: rect.midX, y: rect.midY)
                .animation(.easeInOut(duration: 0.30), value: isLocked)

                // Tap-to-focus indicator
                if let focusPoint {
                    RoundedRectangle(cornerRadius: RipeCheckTheme.radiusControl, style: .continuous)
                        .stroke(RipeCheckTheme.flesh, lineWidth: 2)
                        .frame(width: 68, height: 68)
                        .position(focusPoint)
                        .transition(.scale.combined(with: .opacity))
                }
            }
            .animation(.spring(response: 0.28, dampingFraction: 0.84), value: rect)
            .allowsHitTesting(false)
        }
    }
}

private struct ReticleCorners: Shape {
    let cornerRadius: CGFloat
    let armLength: CGFloat

    func path(in rect: CGRect) -> Path {
        var path = Path()
        let r = cornerRadius
        // Each corner arm spans `armLength` (48pt) total from corner outer edge
        let straight = max(0, armLength - r)

        // Top-left
        path.move(to: CGPoint(x: rect.minX, y: rect.minY + r + straight))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.minY + r))
        path.addArc(
            center: CGPoint(x: rect.minX + r, y: rect.minY + r),
            radius: r,
            startAngle: .degrees(180),
            endAngle: .degrees(270),
            clockwise: false
        )
        path.addLine(to: CGPoint(x: rect.minX + r + straight, y: rect.minY))

        // Top-right
        path.move(to: CGPoint(x: rect.maxX - r - straight, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX - r, y: rect.minY))
        path.addArc(
            center: CGPoint(x: rect.maxX - r, y: rect.minY + r),
            radius: r,
            startAngle: .degrees(270),
            endAngle: .degrees(0),
            clockwise: false
        )
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.minY + r + straight))

        // Bottom-right
        path.move(to: CGPoint(x: rect.maxX, y: rect.maxY - r - straight))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - r))
        path.addArc(
            center: CGPoint(x: rect.maxX - r, y: rect.maxY - r),
            radius: r,
            startAngle: .degrees(0),
            endAngle: .degrees(90),
            clockwise: false
        )
        path.addLine(to: CGPoint(x: rect.maxX - r - straight, y: rect.maxY))

        // Bottom-left
        path.move(to: CGPoint(x: rect.minX + r + straight, y: rect.maxY))
        path.addLine(to: CGPoint(x: rect.minX + r, y: rect.maxY))
        path.addArc(
            center: CGPoint(x: rect.minX + r, y: rect.maxY - r),
            radius: r,
            startAngle: .degrees(90),
            endAngle: .degrees(180),
            clockwise: false
        )
        path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY - r - straight))

        return path
    }
}
