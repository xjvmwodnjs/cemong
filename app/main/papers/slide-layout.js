'use strict';
const { decl, REL, namespaces, FONT, ACCENT } = require('./xml');
const { rel, rels } = require('./package');

const P = namespaces.slides;
const A = namespaces.drawing;
const NS = ' xmlns:p="' + P + '" xmlns:a="' + A + '" xmlns:r="' + REL + '"';
const MAIN = 'ppt/presentation.xml';
const TYPE = 'presentationml.';
const MASTER = 'ppt/slideMasters/slideMaster1.xml';
const LAYOUT = 'ppt/slideLayouts/slideLayout1.xml';
const NOTES = 'ppt/notesMasters/notesMaster1.xml';
const THEME = 'ppt/theme/theme1.xml';
const WIDTH = 12192000, HEIGHT = 6858000;
const group = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const background = '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>';
const colorMap = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const inherited = '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';
const placeholder = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const features = '<a:latin typeface="' + FONT + '"/><a:ea typeface="' + FONT + '"/><a:cs typeface="' + FONT + '"/>';
const theme = decl + '<a:theme xmlns:a="' + A + '" name="기본"><a:themeElements><a:clrScheme name="기본">' +
  Object.entries({ dk1: '1F2933', lt1: 'FFFFFF', dk2: '354352', lt2: 'F2F5F8', accent1: ACCENT, accent2: ACCENT, accent3: ACCENT, accent4: ACCENT, accent5: ACCENT, accent6: ACCENT, hlink: ACCENT, folHlink: ACCENT })
    .map(([key, color]) => '<a:' + key + '><a:srgbClr val="' + color + '"/></a:' + key + '>').join('') +
  '</a:clrScheme><a:fontScheme name="기본"><a:majorFont>' + features + '</a:majorFont><a:minorFont>' + features + '</a:minorFont></a:fontScheme>' +
  '<a:fmtScheme name="기본"><a:fillStyleLst>' + placeholder.repeat(3) + '</a:fillStyleLst><a:lnStyleLst>' +
  [6350, 12700, 19050].map((w) => '<a:ln w="' + w + '" cap="flat" cmpd="sng" algn="ctr">' + placeholder + '<a:prstDash val="solid"/></a:ln>').join('') +
  '</a:lnStyleLst><a:effectStyleLst>' + '<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3) +
  '</a:effectStyleLst><a:bgFillStyleLst>' + placeholder.repeat(3) + '</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>';
const base = '<p:cSld>' + background + '<p:spTree>' + group + '</p:spTree></p:cSld>';
const noteMaster = decl + '<p:notesMaster' + NS + '>' + base + colorMap + '</p:notesMaster>';

function masters(withNotes) {
  const parts = {
    [MASTER]: decl + '<p:sldMaster' + NS + '>' + base + colorMap + '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>',
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels(rel('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'), rel('rId2', 'theme', '../theme/theme1.xml')),
    [LAYOUT]: decl + '<p:sldLayout' + NS + ' type="blank" preserve="1">' + base + inherited + '</p:sldLayout>',
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels(rel('rId1', 'slideMaster', '../slideMasters/slideMaster1.xml')),
    [THEME]: theme
  };
  const types = { [MASTER]: TYPE + 'slideMaster', [LAYOUT]: TYPE + 'slideLayout', [THEME]: 'theme' };
  if (withNotes) {
    parts[NOTES] = noteMaster;
    parts['ppt/notesMasters/_rels/notesMaster1.xml.rels'] = rels(rel('rId1', 'theme', '../theme/theme1.xml'));
    types[NOTES] = TYPE + 'notesMaster';
  }
  return { parts, types };
}
module.exports = { masters, noteMaster, TYPE, MAIN, MASTER, LAYOUT, NOTES, THEME, NS, A, WIDTH, HEIGHT, group, background, inherited, features };
