"""Rebuild the English single-word assets from the pinned KittenTTS files.

Usage: python scripts/prepare-voice.py PATH_TO_MODEL_AND_VOICES
The repository includes the output. No Python packages are needed to build the extension.
"""
import hashlib
from pathlib import Path
import sys

import numpy as np
import onnx
from onnx import helper, numpy_helper
import onnxruntime as ort


def prepare(source):
    voice = Path(__file__).resolve().parents[1] / 'public' / 'voice'
    model = source / 'kitten_tts_nano_v0_8.onnx'
    speakers = source / 'voices.npz'
    for path, digest in [
        (model, 'f7b0afcbee92870b32b8e0276d855b954dc25470c9f051b376ac7eee537c76fc'),
        (speakers, '8aa7cee235abb0739cb51e6559685f65a4dacd95568833d05699b1633f519b3f')
    ]:
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f'Unexpected input file: {path}')

    # Limit the initial padding token to 12 frames (~300 ms) before decoding.
    # Keep every speech token, including the final consonant, at its predicted duration.
    graph = onnx.load(model)
    nodes = graph.graph.node
    idx = next(i for i, node in enumerate(nodes) if list(node.output) == ['duration'])
    nodes[idx].output[0] = 'predicted_duration'
    graph.graph.initializer.extend([
        numpy_helper.from_array(np.array([0], dtype=np.int64), 'padding_index'),
        numpy_helper.from_array(np.array([12], dtype=np.int64), 'padding_limit')
    ])
    for offset, node in enumerate([
        helper.make_node('Gather', ['predicted_duration', 'padding_index'], ['padding_frames']),
        helper.make_node('Min', ['padding_frames', 'padding_limit'], ['onset']),
        helper.make_node('ScatterElements', ['predicted_duration', 'padding_index', 'onset'], ['duration'], axis=0)
    ], start=1):
        nodes.insert(idx + offset, node)

    # Re-export via ORT so the upstream Loop's implicit inputs precede their consumer.
    options = ort.SessionOptions()
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL
    options.optimized_model_filepath = str(voice / model.name)
    ort.InferenceSession(graph.SerializeToString(), options, providers=['CPUExecutionProvider'])
    onnx.checker.check_model(options.optimized_model_filepath)

    # Fixed style references avoid inconsistent timbre on very short words.
    with np.load(speakers, allow_pickle=False) as data:
        styles = np.stack([data['expr-voice-3-f'][50], data['expr-voice-2-m'][50]])
        styles.astype('<f4').tofile(voice / 'styles.bin')


if __name__ == '__main__':
    prepare(Path(sys.argv[1]))
