print("\n======================================")
print("         VISTRA LIBRARY CHECKER       ")
print("======================================\n")

libraries = [
    ("ultralytics", "ultralytics"),
    ("opencv-python (cv2)", "cv2"),
    ("numpy", "numpy"),
    ("torch (PyTorch)", "torch"),
    ("torchvision", "torchvision"),
    ("torchaudio", "torchaudio"),
    ("tensorflow", "tensorflow"),
    ("librosa", "librosa"),
    ("sounddevice", "sounddevice"),
    ("soundfile", "soundfile"),
    ("openai-whisper", "whisper"),
    ("flask", "flask"),
    ("flask_socketio", "flask_socketio"),
    ("python-socketio", "socketio"),
    ("requests", "requests"),
    ("pydub", "pydub"),            # Needed for WhatsApp voice
    ("scikit-learn", "sklearn"),
]

def check_library(display_name, import_name):
    try:
        __import__(import_name)
        print(f"[✔] {display_name} is installed")
    except Exception as e:
        print(f"[✖] {display_name} is NOT installed")

print("Checking all required libraries...\n")

for lib in libraries:
    check_library(lib[0], lib[1])

print("\n======================================")
print("       LIBRARY CHECK COMPLETE         ")
print("======================================\n")
