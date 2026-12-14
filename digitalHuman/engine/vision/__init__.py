from .visionFactory import VisionFactory

__all__ = ["VisionFactory", "FaceLipDetector", "OpenCVFaceDetector"]


def __getattr__(name):
    if name == "FaceLipDetector":
        from .faceLipDetector import FaceLipDetector
        return FaceLipDetector
    if name == "OpenCVFaceDetector":
        from .opencvFaceDetector import OpenCVFaceDetector
        return OpenCVFaceDetector
    raise AttributeError(name)
