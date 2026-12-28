"""Store only short mono PCM samples. Never give Windows a user path or codec."""
import base64
import binascii
import io
import threading
import wave

RATE = 24000
MAX_BYTES = RATE * 2 * 10
_playing = threading.Lock()
_INVALID = '提示音数据无效，请重新导入。'


def decode(value):
    if value is None:  # Reset to the system sound.
        return None
    if not isinstance(value, str) or len(value) > 4 * (MAX_BYTES // 3):
        raise ValueError(_INVALID)
    try:
        pcm = base64.b64decode(value, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError(_INVALID) from exc
    if not pcm or len(pcm) % 2 or len(pcm) > MAX_BYTES:
        raise ValueError(_INVALID)
    return pcm


def stored(service):
    with service.db() as db:
        row = db.execute('SELECT pcm FROM nx_chime WHERE id=1').fetchone()
    return row[0] if row else None


def as_wave(pcm):
    if not isinstance(pcm, bytes) or not pcm or len(pcm) % 2 or len(pcm) > MAX_BYTES:
        raise ValueError(_INVALID)
    stream = io.BytesIO()
    with wave.open(stream, 'wb') as wav:
        wav.setparams((1, 2, RATE, 0, 'NONE', 'not compressed'))
        wav.writeframes(pcm)
    return stream.getvalue()


def play(pcm, default):
    """SND_MEMORY is synchronous. Coalesce overlapping sounds off the job thread."""
    if pcm is None:
        return default()
    data = as_wave(pcm)
    if not _playing.acquire(blocking=False):
        raise ValueError('上一段提示音还在播放。')

    def run():
        try:
            import winsound
            winsound.PlaySound(data, winsound.SND_MEMORY | getattr(winsound, 'SND_SYSTEM', 0))
        except (ImportError, RuntimeError, OSError):
            try:
                default()
            except ValueError:
                pass
        finally:
            _playing.release()

    try:
        threading.Thread(target=run, daemon=True, name='nexus-chime').start()
    except RuntimeError:
        _playing.release()
        raise
