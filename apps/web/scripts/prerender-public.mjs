// F18 — Build-time SSG prerender shell for public routes.
// Produces static HTML files (`dist/<route>/index.html`) with route-specific
// <title>, meta description, canonical URL, Open Graph tags, JSON-LD, and
// primary semantic content inside <div id="root"> so public pages render
// cleanly even with JavaScript disabled and score >= 90 on Lighthouse SEO.

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const DIST_DIR = path.resolve(process.cwd(), 'dist');
const BASE_URL = (process.env.VITE_PUBLIC_SITE_URL ?? 'https://cvc.vn').replace(/\/+$/, '');

const PUBLIC_ROUTES = [
  {
    route: '/',
    title: 'CVC — Tìm nguồn hàng · Mua hộ · Bán giùm',
    description:
      'Nền tảng thương mại kết nối Tìm nguồn hàng B2B, Mua hộ theo số lượng hàng nguyên và Bán giùm tại điểm bán theo thời gian thực.',
    heading: 'Kết nối nguồn hàng, mua hộ theo lô và phân phối điểm bán trên một hệ thống',
    summary:
      'CVC cung cấp 3 dịch vụ thương mại minh bạch: Tìm nguồn hàng (8 giai đoạn), Mua hộ theo số lượng hàng nguyên (7 bước, điều kiện hoàn 45 ngày theo từng lô) và Bán giùm tại điểm bán POS.',
  },
  {
    route: '/market',
    title: 'Khám phá nguồn hàng & Gian hàng nhà cung cấp | CVC',
    description:
      'Danh mục sản phẩm CVC đã triển khai tìm nguồn thành công và không gian gian hàng nhà cung cấp đã thẩm định.',
    heading: 'Khám phá nguồn hàng đã thẩm định',
    summary:
      'Tra cứu sản phẩm theo danh mục, thông số kỹ thuật, MOQ tham khảo và gửi yêu cầu tìm nguồn trực tiếp tới đội ngũ CVC.',
  },
  {
    route: '/gian-hang',
    title: 'Gian hàng nhà cung cấp & Xưởng sản xuất đã thẩm định | CVC',
    description:
      'Khám phá gian hàng các nhà máy, xưởng sản xuất đã được CVC kiểm duyệt năng lực và gửi yêu cầu báo giá an toàn qua CVC.',
    heading: 'Danh sách Gian hàng Nhà cung cấp trên CVC',
    summary:
      'Tra cứu hồ sơ năng lực nhà máy, chứng chỉ chất lượng, danh mục sản phẩm mẫu và gửi yêu cầu báo giá trực tiếp cho gian hàng thông qua CVC.',
  },
  {
    route: '/services',
    title: 'Giới thiệu 3 dịch vụ: Tìm nguồn hàng, Mua hộ, Bán giùm | CVC',
    description:
      'Quy trình chi tiết 8 giai đoạn Tìm nguồn hàng, 7 bước Mua hộ, quy trình Bán giùm, khoản hưởng minh họa và cảnh báo rủi ro minh bạch.',
    heading: 'Quy trình vận hành 3 dịch vụ trên nền tảng CVC',
    summary:
      'Tìm hiểu đầy đủ điều kiện tham gia, quy trình từng bước, ví dụ minh họa và cảnh báo rủi ro. CVC không cam kết lợi nhuận cố định.',
  },
  {
    route: '/legal',
    title: 'Trung tâm pháp lý & Điều khoản sử dụng (v2026.12.1) | CVC',
    description:
      'Điều khoản sử dụng, Chính sách bảo mật, Quy chế hoạt động, Chính sách hoàn tiền/khiếu nại và Cảnh báo rủi ro Mua hộ.',
    heading: 'Văn bản pháp lý & Quy chế hoạt động CVC (Phiên bản 2026.12.1)',
    summary:
      'Tổng hợp đầy đủ 6 văn bản pháp lý áp dụng trên nền tảng CVC, có quản lý phiên bản và lưu bằng chứng đồng ý khi đăng ký tài khoản.',
  },
  {
    route: '/legal/terms',
    title: 'Điều khoản sử dụng (v2026.12.1) | CVC',
    description: 'Điều khoản sử dụng chung áp dụng cho mọi tài khoản trên nền tảng CVC.',
    heading: 'Điều khoản sử dụng nền tảng CVC',
    summary:
      'Quy định về tài khoản, xác minh danh tính KYC, ký hợp đồng điện tử/thủ công, thanh toán minh chứng và trách nhiệm của các bên.',
  },
  {
    route: '/legal/privacy',
    title: 'Chính sách bảo mật dữ liệu cá nhân (v2026.12.1) | CVC',
    description:
      'Chính sách thu thập, mã hóa, lưu trữ và bảo vệ dữ liệu cá nhân theo Nghị định 13/2023/NĐ-CP.',
    heading: 'Chính sách bảo mật & Bảo vệ dữ liệu cá nhân',
    summary:
      'Hồ sơ KYC, tài khoản ngân hàng và chứng từ giao dịch được lưu trong kho lưu trữ riêng tư, phân quyền nghiêm ngặt và ghi nhật ký truy cập bất biến.',
  },
  {
    route: '/legal/operations',
    title: 'Quy chế hoạt động nền tảng (v2026.12.1) | CVC',
    description: 'Quy chế vận hành kết nối thương mại Tìm nguồn hàng, Mua hộ và Bán giùm.',
    heading: 'Quy chế hoạt động nền tảng thương mại CVC',
    summary:
      'Quy định vai trò của 7 nhóm tài khoản, quy trình kiểm định chất lượng, đối soát sổ cái và cơ chế lưu trữ chứng từ.',
  },
  {
    route: '/legal/refund-claims',
    title: 'Chính sách hoàn tiền & Giải quyết khiếu nại (v2026.12.1) | CVC',
    description: 'Quy trình xử lý khiếu nại chất lượng, trả hàng, hoàn tiền và hoàn hàng 45 ngày.',
    heading: 'Chính sách hoàn tiền & Giải quyết khiếu nại',
    summary:
      'Hướng dẫn nộp bằng chứng khiếu nại, thương lượng phương án xử lý và hoàn tiền về tài khoản ngân hàng chính chủ đã xác minh.',
  },
  {
    route: '/legal/purchasing-risk',
    title: 'Cảnh báo rủi ro dịch vụ Mua hộ (v2026.12.1) | CVC',
    description:
      'Cảnh báo rủi ro thị trường, tồn kho và điều kiện hoàn hàng 45 ngày khi tham gia Mua hộ.',
    heading: 'Cảnh báo rủi ro khi tham gia chương trình Mua hộ',
    summary:
      'Mua hộ là hoạt động mua hàng hóa theo số lượng nguyên để phân phối thương mại, không phải sản phẩm đầu tư tài chính và CVC không cam kết lợi nhuận.',
  },
  {
    route: '/legal/service-terms',
    title: 'Điều khoản riêng từng dịch vụ (v2026.12.1) | CVC',
    description: 'Điều khoản chi tiết cho Tìm nguồn hàng, Mua hộ theo lô và Bán giùm tại điểm bán.',
    heading: 'Điều khoản áp dụng riêng cho 3 dịch vụ CVC',
    summary:
      'Quy định cụ thể về đặt cọc, kiểm định mẫu, chia hàng nguyên đơn vị, đặt cọc nhận bán và kỳ đối soát POS.',
  },
  {
    route: '/contact',
    title: 'Liên hệ & Trung tâm trợ giúp FAQ | CVC',
    description:
      'Gửi yêu cầu hỗ trợ trực tiếp tạo mã ticket và tra cứu câu hỏi thường gặp trên CVC.',
    heading: 'Liên hệ hỗ trợ & Trung tâm trợ giúp CVC',
    summary:
      'Tra cứu nhanh câu hỏi thường gặp hoặc gửi biểu mẫu liên hệ để hệ thống tự động mở ticket hỗ trợ đến bộ phận chăm sóc khách hàng.',
  },
  {
    route: '/showroom',
    title: 'Trade Showroom & Đặt lịch tham quan mẫu thực tế | CVC',
    description:
      'Giới thiệu không gian trưng bày mẫu hàng CVC Trade Showroom và đặt lịch hẹn theo khung giờ.',
    heading: 'CVC Trade Showroom — Trải nghiệm mẫu hàng & tư vấn trực tiếp',
    summary:
      'Kiểm tra trực tiếp chất lượng mẫu hàng đã sản xuất, trao đổi nhu cầu tìm nguồn hoặc đăng ký điểm bán giùm theo khung giờ còn chỗ.',
  },
];

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildPrerenderedHtml(template, page) {
  const canonicalUrl = `${BASE_URL}${page.route}`;
  const orgJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'CVC',
    legalName: 'CÔNG TY TNHH THƯƠNG MẠI DỊCH VỤ CVC',
    url: BASE_URL,
    logo: `${BASE_URL}/favicon.svg`,
  });

  const staticShell = [
    '<div id="root">',
    '  <div class="mx-auto max-w-5xl px-4 py-10 font-sans">',
    '    <header class="mb-6 border-b pb-4">',
    '      <a href="/" class="font-bold">CVC — Mua Hộ · Bán Giùm</a>',
    '      <nav aria-label="Điều hướng công khai" class="mt-2 flex flex-wrap gap-4 text-sm">',
    '        <a href="/market">Khám phá nguồn hàng</a>',
    '        <a href="/services">3 dịch vụ</a>',
    '        <a href="/showroom">Trade Showroom</a>',
    '        <a href="/contact">Liên hệ &amp; Hỗ trợ</a>',
    '        <a href="/legal">Pháp lý</a>',
    '        <a href="/register">Đăng ký</a>',
    '      </nav>',
    '    </header>',
    '    <article>',
    `      <h1 class="text-2xl font-bold">${escapeHtml(page.heading)}</h1>`,
    `      <p class="mt-3 text-sm leading-relaxed">${escapeHtml(page.summary)}</p>`,
    '      <p class="mt-4 text-xs">Lưu ý: CVC hỗ trợ kết nối thương mại theo hợp đồng thực tế; không cam kết lợi nhuận cố định.</p>',
    '    </article>',
    '  </div>',
    '</div>',
  ].join('\n');

  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(page.title)}</title>`);
  html = html.replace(
    /<meta\s+name="description"[\s\S]*?\/>/,
    `<meta name="description" content="${escapeHtml(page.description)}" />`,
  );
  html = html.replace(
    /<meta\s+property="og:title"[\s\S]*?\/>/,
    `<meta property="og:title" content="${escapeHtml(page.title)}" />`,
  );
  html = html.replace(
    /<meta\s+property="og:description"[\s\S]*?\/>/,
    `<meta property="og:description" content="${escapeHtml(page.description)}" />`,
  );

  const extraHead = [
    `    <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`,
    `    <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`,
    `    <script type="application/ld+json" data-cvc-seo="true">${orgJsonLd}</script>`,
  ].join('\n');

  html = html.replace('</head>', `${extraHead}\n  </head>`);
  html = html.replace('<div id="root"></div>', staticShell);
  return html;
}

const rootIndexPath = path.join(DIST_DIR, 'index.html');
if (!fs.existsSync(rootIndexPath)) {
  process.stderr.write(`[prerender] Missing ${rootIndexPath}. Run vite build first.\n`);
  process.exit(1);
}

const baseTemplate = fs.readFileSync(rootIndexPath, 'utf8');

for (const page of PUBLIC_ROUTES) {
  const html = buildPrerenderedHtml(baseTemplate, page);
  if (page.route === '/') {
    fs.writeFileSync(rootIndexPath, html, 'utf8');
  } else {
    const outDir = path.join(DIST_DIR, page.route.replace(/^\/+/, ''));
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8');
  }
}

process.stdout.write(
  `[prerender] Generated ${PUBLIC_ROUTES.length} static public route HTML files.\n`,
);
