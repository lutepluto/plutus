import AppKit
import Foundation
import Vision

struct CharBox: Codable {
    let ch: String
    let x0: Double
    let top: Double
    let x1: Double
    let bottom: Double
}

struct TextBlock: Codable {
    let text: String
    let confidence: Float
    let x0: Double
    let top: Double
    let x1: Double
    let bottom: Double
    let chars: [CharBox]
}

struct PageResult: Codable {
    let image: String
    let width: Int
    let height: Int
    let blocks: [TextBlock]
}

func recognizePage(path: String) throws -> PageResult {
    let url = URL(fileURLWithPath: path)
    guard let imageSource = CGImageSourceCreateWithURL(url as CFURL, nil),
          let cgImage = CGImageSourceCreateImageAtIndex(imageSource, 0, nil)
    else {
        throw NSError(domain: "vision_ocr", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to load image: \(path)"])
    }

    var blocks: [TextBlock] = []
    let request = VNRecognizeTextRequest { req, _ in
        guard let results = req.results as? [VNRecognizedTextObservation] else { return }
        for obs in results {
            guard let topCandidate = obs.topCandidates(1).first else { continue }
            let str = topCandidate.string
            let bbox = obs.boundingBox
            let bx0 = Double(bbox.origin.x)
            let btop = Double(1.0 - (bbox.origin.y + bbox.size.height))
            let bx1 = Double(bbox.origin.x + bbox.size.width)
            let bbottom = Double(1.0 - bbox.origin.y)

            var charBoxes: [CharBox] = []
            var idx = str.startIndex
            while idx < str.endIndex {
                let nextIdx = str.index(after: idx)
                let chStr = String(str[idx..<nextIdx])
                if let cboxObs = try? topCandidate.boundingBox(for: idx..<nextIdx) {
                    let cb = cboxObs.boundingBox
                    charBoxes.append(CharBox(
                        ch: chStr,
                        x0: Double(cb.origin.x),
                        top: Double(1.0 - (cb.origin.y + cb.size.height)),
                        x1: Double(cb.origin.x + cb.size.width),
                        bottom: Double(1.0 - cb.origin.y)
                    ))
                } else {
                    charBoxes.append(CharBox(ch: chStr, x0: bx0, top: btop, x1: bx1, bottom: bbottom))
                }
                idx = nextIdx
            }

            blocks.append(TextBlock(
                text: str,
                confidence: topCandidate.confidence,
                x0: bx0,
                top: btop,
                x1: bx1,
                bottom: bbottom,
                chars: charBoxes
            ))
        }
    }
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = false

    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    try handler.perform([request])

    return PageResult(
        image: path,
        width: cgImage.width,
        height: cgImage.height,
        blocks: blocks
    )
}

let args = Array(CommandLine.arguments.dropFirst())
if args.isEmpty {
    fputs("Usage: vision_ocr <image1.png> [image2.png ...]\n", stderr)
    exit(2)
}

var results: [PageResult] = []
for path in args {
    do {
        let res = try recognizePage(path: path)
        results.append(res)
    } catch {
        fputs("vision_ocr error: \(error.localizedDescription)\n", stderr)
        exit(1)
    }
}

let encoder = JSONEncoder()
let data = try encoder.encode(results)
FileHandle.standardOutput.write(data)
FileHandle.standardOutput.write(Data([0x0A]))
