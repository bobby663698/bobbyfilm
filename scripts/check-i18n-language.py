"""Looks for words that were written in one language inside another: a Japanese line with a Chinese word in it, a
Spanish line with an English one. The words of a language table should be of that language."""
import re, sys
from pathlib import Path

BASE = Path('D:/bobbyfilm/packages/bobbyfilm/editor/ui/src/i18n')
# what each language's own words look like
HAN = re.compile(r'[一-鿿]')
HANGUL = re.compile(r'[가-힯]')
KANA = re.compile(r'[぀-ゟ゠-ヿ]')
LATIN = re.compile(r'[A-Za-z]')

# the words a language table has in another language is a smell, not always a mistake: names (ComfyUI, bobbyfilm)
# and placeholders ({n}, {url}) are left as they are
ALLOWED = re.compile(r'^(bobbyfilm|ComfyUI|ElevenLabs|Inworld|Volcengine|Alibaba|ByteDance|Tencent|Xiaomi|Moonshot AI|StepFun|Z\.ai|Baidu|Kling|Meituan|Ant Group|China Telecom|Unisound|Migu|Hithink|Skywork|Kuaishou|BobbyFilm|GitHub|YouTube|README|Markdown|HTML|Markdown)$')

problems = []
# what must not be in each table: the scripts of the other languages
# a word that is Chinese and not Japanese either (Japanese uses its own forms)
# Chinese characters that are simplified forms and are not used as they are in Japanese: the ones whose Japanese
# counterpart is a different character (学/學 is not one: Japanese uses 学 too)
# Chinese characters that are simplified forms whose Japanese counterpart is a different character: the ones
# Japanese writes another way (录/録, 页/頁, 这/這, 国/國, 对/対, 时/時, 开/開, 还/還, 说/説, 动/動, 从/從,
# 门/門, 见/見, 车/車, 东/東, 马/馬, 鸟/鳥, 鱼/魚, 鸡/雞)
# Chinese characters that are simplified forms whose Japanese counterpart is a different character: the ones
# Japanese writes another way (录/録, 页/頁, 这/這, 国/國, 对/対, 时/時, 开/開, 还/還, 说/説, 动/動, 从/從,
# 门/門, 见/見, 车/車, 东/東, 马/馬, 鸟/鳥, 鱼/魚, 鸡/雞). The ones Japanese shares with Chinese (語, 業)
# are not here: they are the same character in both.
SIMPLIFIED = re.compile(r'[录谱页这们对时开关还没说么样务动与从众门见车东马鸟鱼鸡]')
CHECKS = [
    ('zh-CN', KANA, 'Japanese kana'),
    ('zh-CN', HANGUL, 'Korean'),
    ('ja', HANGUL, 'Korean'),
    ('ja', SIMPLIFIED, 'a Chinese word'),
    ('ko', KANA, 'Japanese kana'),
    ('ko', SIMPLIFIED, 'a Chinese word'),
    ('es', HAN, 'Chinese characters'),
    ('es', KANA, 'Japanese kana'),
    ('es', HANGUL, 'Korean'),
]
for code, foreign, what in CHECKS:
    path = BASE / f'{code}.ts'
    for i, line in enumerate(path.read_text(encoding='utf-8').split('\n'), 1):
        for m in re.finditer(r":\s*['\"](.+?)['\"]", line):
            value = m.group(1)
            stripped = re.sub(r'\{[^}]*\}', '', value)
            for piece in re.split(r'[,;·—\-|/()、。！？（）「」"]+', stripped):
                piece = piece.strip()
                if not piece or len(piece) < 2:
                    continue
                if foreign.search(piece):
                    problems.append(f'{code}.ts:{i}  {what}: "{piece}"')
                    break

if problems:
    print(f'{len(problems)} line(s) with a word of another language:')
    for p in problems[:60]:
        print('  ', p)
else:
    print('every line is in its own language')
