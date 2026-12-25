"""What is different on a Mac with an Apple chip. On Windows nothing in here is used, apart from the two words below.

MLX runs both models there. WHALE_MLX=1 tries the same code on another computer (bench only)."""
import os, sys

MAC = sys.platform == 'darwin'
MLX = MAC or os.environ.get('WHALE_MLX') == '1'
PC, SYSTEM = ('Mac', 'macOS') if MLX else ('PC', 'Windows')
BOTH = 15e9                # a Mac sold with 16 GB; below that one model runs, without the second check


def memory():
    """Bytes of memory. The graphics part of an Apple chip shares it with everything else."""
    if os.environ.get('WHALE_MEMORY'):
        return int(float(os.environ['WHALE_MEMORY']))
    try:
        return os.sysconf('SC_PAGE_SIZE') * os.sysconf('SC_PHYS_PAGES')
    except (AttributeError, ValueError, OSError):
        return 0


def one_model_only():
    return MLX and 0 < memory() < BOTH


def one_model_message():
    return f'This Mac has {round(memory() / 2**30)} GB of memory, which is enough for one model, so this transcript was not double-checked.'
