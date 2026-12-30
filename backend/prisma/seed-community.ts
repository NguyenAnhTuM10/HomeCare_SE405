/**
 * Bảng tin đời thường cho Cộng đồng (docs/specs/community.md): cẩm nang, khoe nhà, chuyện nhà, hỏi đáp và video
 * không gắn món. Phần lớn bài chỉ là chia sẻ; món đồ chỉ xuất hiện khi có người chỉ chỗ mua trong bình luận.
 * Bài bán hàng nằm ở `seed-market.ts`. Ảnh thật trong `demo-media/nha/` theo CC0, nguồn ghi ở `NGUON-ANH.md`.
 */
import { categoryOfText } from '../src/common/market/category-words';
import type { CommunityTopic, PrismaClient, UserRole } from '../src/generated/prisma/client';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const uuid = (group: number, index: number) =>
  `d0000000-${String(group).padStart(4, '0')}-4000-8000-${String(index).padStart(12, '0')}`;

/** Hàng xóm: dùng lại tài khoản theo dõi mẫu (`khach.N@homecare.test`), đặt thêm tên, ảnh và lời giới thiệu. */
const neighbours = [
  {
    key: 'ha',
    fan: 2,
    name: 'Hà và bé Mướp',
    bio: 'Hai vợ chồng, một mèo, căn hộ 52 m².',
    avatar: 'meo-nam',
  },
  {
    key: 'huy',
    fan: 3,
    name: 'Huy trồng cây',
    bio: 'Ban công 3 m² mà tham.',
    avatar: 'cay-goc-nha',
  },
  {
    key: 'lan',
    fan: 4,
    name: 'Mẹ Lan hai nhóc',
    bio: 'Nhà lúc nào cũng có đồ chơi dưới chân.',
    avatar: 'giuong-xanh',
  },
  {
    key: 'nhat',
    fan: 5,
    name: 'Nhật tự sửa',
    bio: 'Hỏng gì cũng mở ra xem thử trước.',
    avatar: 'den-ban',
  },
  { key: 'vy', fan: 6, name: 'Vy phòng trọ', bio: '18 m² nhưng phải xinh.', avatar: 'ghe-vang' },
  {
    key: 'phuc',
    fan: 7,
    name: 'Gia Phúc',
    bio: 'Mới cưới, đang học dọn nhà.',
    avatar: 'phong-ngu-nau',
  },
  {
    key: 'yen',
    fan: 8,
    name: 'Yến vào bếp',
    bio: 'Nấu nhiều, rửa còn nhiều hơn.',
    avatar: 'rau-cu',
  },
] as const;
type Neighbour = (typeof neighbours)[number]['key'];
type Member = 'khang' | 'linh' | 'han' | 'tuan' | 'minh';
type Author = Neighbour | Member | 'TECH-088' | 'TECH-041';

type Line = {
  who: Author;
  body: string;
  /** Hình của món trên Chợ được chỉ chỗ mua, `cu:` là đồ cũ. */
  item?: string;
  replies?: Omit<Line, 'replies'>[];
};
type Post = {
  who: Author;
  topic: CommunityTopic;
  title?: string;
  photos?: string[];
  clip?: string;
  hoursAgo: number;
  body: string;
  likes: number;
  comments?: Line[];
};

const posts: Post[] = [
  {
    who: 'ha',
    topic: 'HOME_TOUR',
    clip: 'nha-buoi-sang',
    hoursAgo: 0.7,
    body: 'Sáng chủ nhật nhà mình chỉ có vậy: mở rèm, pha ấm trà, và một bé mèo đi kiểm tra từng góc.',
    likes: 30,
    comments: [
      { who: 'lan', body: 'Nhìn mà ghen tị, nhà mình giờ này là tiếng hai đứa giành đồ chơi 😂' },
      {
        who: 'vy',
        body: 'Sàn nhà bạn là gỗ thật hay sàn nhựa vân gỗ vậy?',
        replies: [
          {
            who: 'ha',
            body: 'Gỗ công nghiệp thôi bạn, chủ cũ để lại. Mình chỉ lau ẩm chứ không lau ướt.',
          },
          { who: 'vy', body: 'Cảm ơn bạn, trông ấm ghê.' },
        ],
      },
    ],
  },
  {
    who: 'yen',
    topic: 'TIP',
    title: 'Dọn bếp 15 phút mỗi tối, sáng dậy thấy nhẹ cả người',
    photos: ['bep-trang', 'ngan-keo'],
    hoursAgo: 1.5,
    body: `Trước mình hay để tới cuối tuần mới dọn, giờ mỗi tối làm đúng 15 phút theo thứ tự này:

1. Ngâm nồi chảo với nước ấm ngay khi tắt bếp, ăn xong là rửa được liền.
2. Lau mặt bếp lúc còn hơi ấm, dầu chưa kịp khô nên lau một lượt là sạch.
3. Đổ rác nhà bếp, kể cả khi túi chưa đầy. Đây là chỗ làm bếp có mùi nhất.
4. Lau khô bồn rửa. Nghe thừa nhưng nhờ vậy mà bồn không bị ố trắng.
5. Để sẵn ấm nước và ly cho sáng mai.

Ngăn kéo thì mình chia ô, mỗi loại một ô nên cả nhà ai cất cũng đúng chỗ.`,
    likes: 37,
    comments: [
      { who: 'phuc', body: 'Bước 4 đúng thật, bồn nhà mình ố trắng mà không hiểu vì sao.' },
      {
        who: 'lan',
        body: 'Khay chia ngăn kéo bạn mua ở đâu vậy?',
        replies: [
          { who: 'yen', body: 'Mình đặt mộc cắt theo ngăn kéo á bạn, khoảng 200 nghìn.' },
          {
            who: 'han',
            body: 'Nếu là gia vị thì mình dùng bộ hũ này, có nhãn dán sẵn.',
            item: 'jars',
          },
          { who: 'lan', body: 'Để mình xem thử, cảm ơn hai bạn nha!' },
        ],
      },
      {
        who: 'TECH-041',
        body: 'Thêm một ý: lau luôn mép lưới lọc máy hút mùi, vài ngày một lần thôi là khỏi phải ngâm lâu.',
      },
    ],
  },
  {
    who: 'lan',
    topic: 'QUESTION',
    photos: ['san-go'],
    hoursAgo: 3,
    body: 'Mọi người ơi, có cách nào lau sàn gỗ cho đỡ cực mà không để lại vệt nước không? Nhà mình hai nhóc làm đổ suốt, lau tay mỗi ngày đuối quá 😭',
    likes: 13,
    comments: [
      {
        who: 'linh',
        body: 'Vệt nước là do khăn ướt quá đó bạn. Vắt tới khi không nhỏ giọt, lau dọc theo thớ gỗ, rồi mở quạt 5 phút.',
        replies: [
          { who: 'lan', body: 'Mình toàn lau ngang 😅 Để tối thử lại.' },
          { who: 'ha', body: 'Xác nhận cách này được, nhà mình cũng sàn gỗ.' },
        ],
      },
      {
        who: 'khang',
        body: 'Nhà mình dùng cây lau vắt sẵn kiểu này, khỏi cúi, khăn ra vừa ẩm.',
        item: 'mop',
        replies: [
          { who: 'lan', body: 'Khăn của nó giặt máy được không bạn?' },
          {
            who: 'khang',
            body: 'Được bạn, mình giặt chung với giẻ lau, đừng cho nước xả vải là được.',
          },
        ],
      },
      {
        who: 'TECH-041',
        body: 'Đừng dùng nước lau sàn có xà phòng cho gỗ công nghiệp, lâu ngày mép ván sẽ phồng. Nước ấm pha loãng với chút giấm là đủ.',
      },
    ],
  },
  {
    who: 'huy',
    topic: 'DAILY',
    clip: 'goc-cay',
    hoursAgo: 3.6,
    body: 'Cuối tuần của mình: tưới cây, lau từng cái lá, ngồi nhìn. Không năng suất gì hết mà vui.',
    likes: 25,
    comments: [
      {
        who: 'vy',
        body: 'Lau lá luôn hả bạn? Mình tưởng tưới là đủ.',
        replies: [
          {
            who: 'huy',
            body: 'Lá bám bụi thì cây quang hợp kém đó bạn. Khăn ẩm lau nhẹ hai tuần một lần thôi.',
          },
        ],
      },
      { who: 'yen', body: 'Sống chậm vậy mới sướng.' },
    ],
  },
  {
    who: 'ha',
    topic: 'DAILY',
    photos: ['meo-bep'],
    hoursAgo: 5.5,
    body: 'Vừa lau bếp xong đúng 2 phút thì có một bạn đi ngang qua ngồi kiểm tra. Lau lại từ đầu nha 🙂',
    likes: 41,
    comments: [
      { who: 'huy', body: 'Mặt như chủ nhà đi nghiệm thu.' },
      {
        who: 'linh',
        body: 'Cho mình hỏi bé tên gì vậy, dễ thương quá!',
        replies: [{ who: 'ha', body: 'Bé tên Mướp, 4 tuổi, nặng 6 ký 😆' }],
      },
      { who: 'khang', body: 'Nghiệm thu không đạt rồi.' },
    ],
  },
  {
    who: 'vy',
    topic: 'QUESTION',
    photos: ['kep-phoi'],
    hoursAgo: 7,
    body: 'Phòng trọ mình không có ban công, phơi đồ trong phòng hay bị mùi ẩm. Có ai từng ở vậy chưa, mọi người xử lý sao?',
    likes: 12,
    comments: [
      {
        who: 'ha',
        body: 'Mình từng ở trọ 3 năm nè. Giặt xong vắt thêm một lần nữa, phơi cách nhau một gang tay và để quạt thổi thẳng vào. Khô trong buổi tối là không có mùi.',
        replies: [
          { who: 'vy', body: 'Vắt hai lần, sao mình không nghĩ ra ta.' },
          { who: 'phuc', body: 'Cách này hay, nhà mình mùa mưa cũng khổ.' },
        ],
      },
      {
        who: 'nhat',
        body: 'Coi lại lồng giặt nữa bạn. Mùi thường nằm sẵn trong máy, chạy một lượt nước nóng không đồ là đỡ hẳn.',
      },
      {
        who: 'minh',
        body: 'Phòng nhỏ thì một cây quạt đứng để thấp là đủ, khỏi mua máy sấy tốn điện.',
        item: 'fan',
      },
    ],
  },
  {
    who: 'phuc',
    topic: 'HOME_TOUR',
    photos: ['phong-ngu-trang', 'giuong-xanh'],
    hoursAgo: 8.5,
    body: 'Hai vợ chồng tự dọn lại phòng ngủ trong một ngày thứ bảy. Bỏ bớt đồ, thay rèm trắng, xong tự nhiên thấy phòng rộng gấp đôi. Khoe chút xíu ạ.',
    likes: 33,
    comments: [
      { who: 'linh', body: 'Rèm trắng hợp quá! Nhớ giặt mỗi tháng nha, bụi bám nhanh lắm.' },
      {
        who: 'lan',
        body: 'Bỏ bớt đồ là bước khó nhất 😂',
        replies: [{ who: 'phuc', body: 'Vợ mình đứng canh, không cho giữ lại cái nào.' }],
      },
    ],
  },
  {
    who: 'huy',
    topic: 'TIP',
    title: '5 loại cây khó chết cho nhà ít nắng',
    photos: ['cay-goc-nha', 'luoi-ho'],
    hoursAgo: 10,
    body: `Mình từng làm chết không ít cây nên danh sách này là thật lòng:

• Lưỡi hổ: 2 tuần tưới một lần, quên cũng không sao.
• Kim tiền: hợp góc phòng, đừng để úng nước.
• Trầu bà: cắm nước cũng sống, leo kệ rất đẹp.
• Lan ý: thiếu nước là lá rũ, tưới xong nửa tiếng đứng lên lại.
• Vạn niên thanh: chịu được phòng máy lạnh.

Chung một quy tắc: chọc ngón tay xuống đất 2 cm, thấy khô mới tưới. Cây trong nhà chết vì tưới nhiều hơn là vì khát.`,
    likes: 47,
    comments: [
      {
        who: 'ha',
        body: 'Nhà có mèo thì lưu ý giúp mình: trầu bà, lan ý, vạn niên thanh đều gây ngộ độc nếu mèo cắn lá.',
        replies: [
          {
            who: 'huy',
            body: 'Đúng rồi, cảm ơn bạn nhắc. Nhà có thú cưng thì treo cao hoặc chọn cây lan chi.',
          },
          { who: 'vy', body: 'Thông tin quý quá, mình lưu lại.' },
        ],
      },
      {
        who: 'han',
        body: 'Chậu nhỏ để bệ cửa sổ thì hợp với loại nào bạn?',
        replies: [{ who: 'huy', body: 'Sen đá đó bạn, miễn cửa sổ có nắng.' }],
      },
    ],
  },
  {
    who: 'yen',
    topic: 'TIP',
    clip: 'don-bep',
    hoursAgo: 12.5,
    body: 'Ba thứ giữ cho mặt bếp luôn trống: khay cho đồ dùng mỗi ngày, móc treo cho muôi vá, còn lại cất hết vào tủ.',
    likes: 28,
    comments: [{ who: 'phuc', body: 'Bếp nhà mình đang trưng bày nguyên bộ nồi 🙃' }],
  },
  {
    who: 'khang',
    topic: 'QUESTION',
    photos: ['phong-tam'],
    hoursAgo: 13,
    body: 'Vết ố trắng quanh chân vòi với vách kính phòng tắm chà hoài không ra. Ai có cách nào nhẹ nhàng hơn không ạ?',
    likes: 17,
    comments: [
      {
        who: 'linh',
        body: 'Cặn vôi đó bạn. Lấy khăn giấy tẩm giấm đắp lên 20 phút rồi lau, khỏi chà. Tắm xong gạt nước trên kính là tháng sau không bị lại.',
        replies: [
          { who: 'khang', body: 'Vừa thử xong, ra được 8 phần! Cảm ơn Linh.' },
          { who: 'nhat', body: 'Vòi mạ thì đắp 5 phút thôi nha, để lâu xỉn lớp mạ.' },
        ],
      },
      {
        who: 'yen',
        body: 'Mình lười pha nên dùng chai xịt sẵn này, chỗ ố lâu năm thì xịt hai lần.',
        item: 'spray',
      },
      {
        who: 'TECH-041',
        body: 'Nếu ống ra vòi cũng yếu nước thì tháo đầu lọc ngâm giấm luôn một thể, cặn vôi hay nghẹt chỗ đó.',
      },
    ],
  },
  {
    who: 'tuan',
    topic: 'HOME_TOUR',
    photos: ['phong-khach-den', 'ghe-cam'],
    hoursAgo: 15,
    body: 'Phòng khách này 100% là đồ cũ: sofa, bàn, đèn, cả cái ghế gỗ. Tính ra chưa bằng nửa giá mua mới, mà món nào cũng có một câu chuyện.',
    likes: 39,
    comments: [
      {
        who: 'vy',
        body: 'Cái ghế gỗ đẹp dữ, bạn tự đánh lại dầu hả?',
        replies: [
          {
            who: 'tuan',
            body: 'Chà giấy nhám mịn rồi lau hai lớp dầu lanh thôi bạn, một buổi chiều là xong.',
          },
        ],
      },
      { who: 'khang', body: 'Truyền cảm hứng ghê, nhà mới của mình chắc cũng đi đường này.' },
    ],
  },
  {
    who: 'nhat',
    topic: 'TIP',
    title: 'Bồn rửa chén thoát chậm: thử 4 bước này trước khi gọi thợ',
    photos: ['rua-tay'],
    hoursAgo: 17,
    body: `1. Vớt rác ở lưới lọc, đổ một ấm nước nóng khoảng 60 độ để tan mỡ. Ống nhựa thì đừng dùng nước đang sôi.
2. Rắc nửa chén baking soda, đổ nửa chén giấm, bịt miệng cống 15 phút.
3. Xả lại bằng nước nóng.
4. Vẫn chậm thì đặt cái xô bên dưới, vặn cốc chữ U ra. Mười lần thì tám lần rác nằm ở đó.

Lưu ý: đừng trộn các loại bột thông cống với nhau, có thể sinh khí độc. Làm hết 4 bước mà vẫn nghẹt thì nghẹt ở đoạn ống trong tường, lúc đó hãy gọi thợ.`,
    likes: 51,
    comments: [
      {
        who: 'TECH-088',
        body: 'Viết chuẩn. Lúc lắp lại cốc chữ U nhớ đặt đúng vòng đệm cao su, nhiều nhà lắp xong bị rỉ nước vì chỗ này.',
        replies: [{ who: 'nhat', body: 'Cảm ơn anh thợ đã duyệt bài 😄' }],
      },
      { who: 'lan', body: 'Lần trước mình đổ nước sôi, hèn gì ống bị cong.' },
    ],
  },
  {
    who: 'lan',
    topic: 'DAILY',
    hoursAgo: 19,
    body: 'Hôm nay hai đứa tự dọn đồ chơi vô thùng mà không cần nhắc. Bí quyết: bật một bài hát, hết bài là phải xong. Mẹ đứng xem mà muốn khóc.',
    likes: 56,
    comments: [
      { who: 'yen', body: 'Mai áp dụng cho chồng luôn.' },
      { who: 'ha', body: 'Cười xỉu với bình luận trên 🤣' },
      { who: 'phuc', body: 'Tui là chồng, tui thấy bị nhắc tên.' },
    ],
  },
  {
    who: 'phuc',
    topic: 'HOME_TOUR',
    clip: 'phong-ngu',
    hoursAgo: 22,
    body: 'Ba góc phòng ngủ mình lưu lại làm mẫu trước khi dọn. Bạn thích góc nào nhất?',
    likes: 21,
    comments: [
      { who: 'vy', body: 'Góc thứ hai, nhiều nắng.' },
      { who: 'huy', body: 'Thêm một chậu cây là tròn điểm.' },
    ],
  },
  {
    who: 'ha',
    topic: 'QUESTION',
    photos: ['meo-nam'],
    hoursAgo: 24,
    body: 'Hỏi hội nuôi mèo: lông bám sofa nỉ thì mọi người làm sao cho nhanh? Lăn dính hoài tốn giấy mà không sạch.',
    likes: 22,
    comments: [
      {
        who: 'yen',
        body: 'Đeo găng tay cao su rửa chén hơi ẩm rồi vuốt một chiều, lông cuộn lại thành cục luôn. Khỏi mua gì.',
        replies: [{ who: 'ha', body: 'Trời ơi hiệu quả thiệt, vừa làm vừa hả hê.' }],
      },
      {
        who: 'linh',
        body: 'Ngày thường thì mình để máy hút bụi cầm tay cạnh sofa, đi ngang hút 1 phút.',
        item: 'vacuum',
      },
      { who: 'huy', body: 'Chải lông cho bé mỗi ngày nữa là giảm được một nửa đó.' },
    ],
  },
  {
    who: 'vy',
    topic: 'BEFORE_AFTER',
    photos: ['ngan-keo'],
    hoursAgo: 27,
    body: 'Trước đó là một mớ muỗng nĩa, dây thun và tương ớt gói quá hạn. Sau 40 phút và một cái khay gỗ thì được như hình. Mở ra đóng vô chục lần cho đã.',
    likes: 26,
    comments: [{ who: 'han', body: 'Cảm giác mở ngăn kéo gọn nó đã thiệt sự.' }],
  },
  {
    who: 'linh',
    topic: 'TIP',
    title: 'Lịch dọn nhà cho người đi làm cả ngày',
    photos: ['phong-khach-sang'],
    hoursAgo: 30,
    body: `Mình không dọn cả nhà một lần nữa, mỗi ngày một khu, tối đa 20 phút:

Thứ hai: phòng tắm
Thứ ba: hút bụi, lau sàn
Thứ tư: bếp và tủ lạnh
Thứ năm: nghỉ
Thứ sáu: giặt ga, khăn
Thứ bảy: một góc bừa nhất nhà
Chủ nhật: không làm gì hết, thiệt

Lỡ một ngày thì bỏ qua, đừng dồn. Dồn là bỏ cuộc liền.`,
    likes: 61,
    comments: [
      { who: 'lan', body: 'Thích nhất dòng thứ năm và chủ nhật.' },
      {
        who: 'phuc',
        body: 'In ra dán tủ lạnh rồi nha.',
        replies: [{ who: 'linh', body: 'Dán xong nhớ làm nữa á 😆' }],
      },
      {
        who: 'khang',
        body: 'Tuần đầu mình theo được 4 trên 6 ngày, vậy là đạt chưa?',
        replies: [{ who: 'linh', body: 'Quá đạt! Mình có tuần được 2 ngày.' }],
      },
    ],
  },
  {
    who: 'khang',
    topic: 'DAILY',
    photos: ['ban-an-sang'],
    hoursAgo: 34,
    body: 'Nhận nhà được đúng một tuần. Chưa có rèm, chưa có tivi, mới có cái bàn với chậu cây mà tối nào cũng muốn về sớm.',
    likes: 45,
    comments: [
      { who: 'linh', body: 'Chúc mừng bạn! Nhà mới thì ưu tiên rèm trước nha, ngủ mới ngon.' },
      {
        who: 'tuan',
        body: 'Sắm từ từ thôi bạn, có những món ở vài tháng mới biết mình cần hay không.',
      },
      { who: 'huy', body: 'Có chậu cây là đúng thứ tự rồi 👍' },
    ],
  },
  {
    who: 'phuc',
    topic: 'QUESTION',
    hoursAgo: 40,
    body: 'Máy giặt nhà mình lúc vắt rung như muốn đi ra khỏi phòng. Có phải hỏng nặng không mọi người, hay tự chỉnh được?',
    likes: 10,
    comments: [
      {
        who: 'TECH-088',
        body: 'Phần lớn là do máy đứng không cân. Bạn thử lắc nhẹ góc trên, chân nào hở thì vặn cho chạm đất. Đồ nặng như chăn thì giặt riêng.',
        replies: [
          { who: 'phuc', body: 'Đúng là một chân bị hở anh ơi. Vặn xong êm ru luôn, em cảm ơn!' },
          {
            who: 'TECH-088',
            body: 'Tốt rồi em. Nếu vẫn kêu lạch cạch lúc không tải thì mới lo tới bạc đạn.',
          },
        ],
      },
      {
        who: 'nhat',
        body: 'Máy mới mua nhớ tháo 4 con ốc vận chuyển phía sau nữa nha, nhiều người quên lắm.',
      },
    ],
  },
  {
    who: 'huy',
    topic: 'HOME_TOUR',
    clip: 'phong-khach',
    hoursAgo: 44,
    body: 'Sưu tầm vài góc phòng khách nhỏ mà thoáng. Điểm chung: sofa có chân, thảm sáng màu, và chừa một mảng tường trống.',
    likes: 19,
    comments: [{ who: 'phuc', body: 'Chừa mảng tường trống đúng là thấy rộng hơn thật.' }],
  },
  {
    who: 'yen',
    topic: 'DAILY',
    photos: ['rau-cu'],
    hoursAgo: 48,
    body: 'Đi chợ về là rửa, để ráo rồi chia hộp liền. Mất nửa tiếng mà cả tuần mở tủ lạnh ra thấy đời dễ thở.',
    likes: 24,
    comments: [
      {
        who: 'lan',
        body: 'Rau lá bạn lót khăn giấy dưới hộp không?',
        replies: [{ who: 'yen', body: 'Có bạn, lót một tờ là rau tươi thêm được mấy ngày.' }],
      },
    ],
  },
  {
    who: 'huy',
    topic: 'TIP',
    clip: 'cay-nho',
    hoursAgo: 22,
    body: 'Ba chậu cây cho người bận: bệ cửa sổ, góc bàn và cạnh sofa. Mỗi tuần tưới đúng một lần vào chủ nhật cho dễ nhớ.',
    likes: 34,
    comments: [{ who: 'vy', body: 'Mình chỉ cần loại nào quên tưới mà vẫn sống 😅' }],
  },
  {
    who: 'phuc',
    topic: 'HOME_TOUR',
    clip: 'goc-sofa',
    hoursAgo: 25,
    body: 'Đi xem ba kiểu sofa trước khi mua. Ngồi thử ít nhất 10 phút rồi mới quyết nha mọi người, nhìn đẹp chưa chắc êm.',
    likes: 26,
    comments: [
      { who: 'tuan', body: 'Nhớ đo luôn cửa ra vào, mình từng mua xong không khiêng lọt.' },
    ],
  },
  {
    who: 'ha',
    topic: 'DAILY',
    clip: 'chu-meo',
    hoursAgo: 27,
    body: 'Một ngày của Mướp: canh cửa bếp, kiểm tra sàn mới lau, rồi nằm nghỉ như vừa làm việc nặng lắm.',
    likes: 52,
    comments: [
      { who: 'lan', body: 'Hai nhóc nhà mình coi đi coi lại 5 lần.' },
      { who: 'huy', body: 'Nhân viên chăm chỉ nhất nhà.' },
    ],
  },
  {
    who: 'nhat',
    topic: 'BEFORE_AFTER',
    clip: 'ban-lam-viec',
    hoursAgo: 31,
    body: 'Dọn lại bàn làm việc: giấu dây điện dưới gầm, đèn để bên tay không thuận, mặt bàn chỉ giữ thứ dùng mỗi ngày.',
    likes: 29,
    comments: [{ who: 'khang', body: 'Dây điện giấu kiểu gì vậy bạn?' }],
  },
  {
    who: 'yen',
    topic: 'TIP',
    clip: 'bep-gon',
    hoursAgo: 33,
    body: 'Kệ chén để hở vẫn gọn nếu xếp theo màu, còn muỗng nĩa thì cho hết vào khay chia ô. Bếp nhìn rộng ra liền.',
    likes: 31,
    comments: [{ who: 'han', body: 'Xếp theo màu là chân ái.' }],
  },
  {
    who: 'lan',
    topic: 'TIP',
    clip: 'phoi-do',
    hoursAgo: 35,
    body: 'Giặt đồ cho nhà có con nhỏ: phân loại ngay từ giỏ, phơi lộn trái, kẹp ở đường may để khỏi hằn vải.',
    likes: 18,
    comments: [{ who: 'vy', body: 'Kẹp ở đường may, giờ mới biết.' }],
  },
  {
    who: 'yen',
    topic: 'QUESTION',
    photos: ['chen-dia'],
    hoursAgo: 21,
    body: 'Chén dĩa sứ xếp chồng hay bị trầy men, mọi người lót gì ở giữa? Nhà mình nấu nhiều nên chén lúc nào cũng cả núi.',
    likes: 11,
    comments: [
      { who: 'han', body: 'Mình cắt giấy lót nướng thành hình tròn, vừa rẻ vừa sạch.' },
      { who: 'lan', body: 'Khăn giấy bếp cũng được á bạn.' },
    ],
  },
  {
    who: 'han',
    topic: 'TIP',
    title: 'Nấu một buổi, ăn ba ngày mà không ngán',
    photos: ['rau-cu', 'bep-xanh'],
    hoursAgo: 23,
    body: `Chủ nhật mình vào bếp 90 phút:

1. Nồi lớn hầm nước dùng, chia ba hộp cấp đông.
2. Chảo xào sẵn hai loại rau củ, để riêng nước xốt.
3. Ướp thịt ba vị khác nhau, tối nào nấu vị đó.

Hôm nào về trễ thì rã đông nước dùng, bỏ thêm mì là xong bữa.`,
    likes: 39,
    comments: [{ who: 'phuc', body: 'Vợ mình vừa chụp màn hình bài này 😆' }],
  },
  {
    who: 'nhat',
    topic: 'TIP',
    title: 'Bộ đồ nghề tối thiểu cho nhà mới',
    photos: ['do-nghe'],
    hoursAgo: 29,
    body: 'Không cần mua cả vali: một búa nhỏ, tua vít đổi đầu, kìm, thước dây, băng keo non và đèn pin. Sáu món này lo được phần lớn việc vặt trong nhà.',
    likes: 27,
    comments: [
      { who: 'khang', body: 'Lưu lại liền, nhà mới đang thiếu đủ thứ.' },
      { who: 'TECH-041', body: 'Thêm bút thử điện nữa là đủ, an toàn trước đã.' },
    ],
  },
  {
    who: 'vy',
    topic: 'BEFORE_AFTER',
    photos: ['ghe-vang'],
    hoursAgo: 32,
    body: 'Phòng toàn đồ trắng, thêm đúng một cái ghế vàng là khác hẳn. Ai mê tối giản mà thấy phòng hơi lạnh thì thử nha.',
    likes: 24,
    comments: [{ who: 'ha', body: 'Màu này mèo nằm lên là thấy lông liền 😂' }],
  },
  {
    who: 'phuc',
    topic: 'DAILY',
    photos: ['phong-ngu-trang'],
    hoursAgo: 37,
    body: 'Lần đầu tự lắp rèm. Đo ba lần, khoan một lần, lệch hai phân. Nhưng tự làm nên nhìn vẫn thương.',
    likes: 22,
    comments: [{ who: 'nhat', body: 'Lệch hai phân là đẹp rồi, lần đầu mình lệch năm.' }],
  },
  {
    who: 'huy',
    topic: 'QUESTION',
    photos: ['cay-la-to'],
    hoursAgo: 38,
    body: 'Cây đa búp đỏ nhà mình rụng ba lá trong một tuần, đất vẫn ẩm. Có ai gặp chưa ạ, mình nên thay chậu hay dời chỗ?',
    likes: 9,
    comments: [
      { who: 'ha', body: 'Đất ẩm hoài là dư nước đó bạn, để khô hẳn rồi tưới lại.' },
      { who: 'huy', body: 'Để mình thử, cảm ơn bạn.' },
    ],
  },
  {
    who: 'lan',
    topic: 'BEFORE_AFTER',
    photos: ['san-go'],
    hoursAgo: 39,
    body: 'Trước: quần áo rải từ cửa tới giường. Sau: mỗi người một giỏ đồ giặt, tối thứ sáu ai đầy giỏ thì tự đem đi giặt.',
    likes: 20,
    comments: [{ who: 'yen', body: 'Chồng mình cần cái giỏ có còi báo.' }],
  },
];

type Upload = (file: string, key: string) => Promise<string>;
type ItemIds = Map<string, { productId: string } | { listingId: string }>;

export async function seedDailyLife(
  prisma: PrismaClient,
  members: Record<Member, string>,
  upload: Upload,
  items: ItemIds,
) {
  const technicians = await prisma.user.findMany({
    where: { technicianCode: { in: ['TECH-088', 'TECH-041'] } },
    select: { id: true, technicianCode: true },
  });
  const ids = { ...members } as Record<Author, string>;
  for (const { id, technicianCode } of technicians) ids[technicianCode as 'TECH-088'] = id;
  for (const [i, { key, fan, name, bio, avatar }] of neighbours.entries()) {
    const userId = uuid(20, fan);
    ids[key] = userId;
    const avatarKey = await upload(`nha/${avatar}.jpg`, `social/${userId}/${uuid(21, i + 1)}.jpg`);
    await prisma.socialProfile.upsert({
      where: { userId },
      create: { userId, displayName: name, bio, avatarKey },
      update: {},
    });
  }
  const roleOf = (who: Author): UserRole => (who.startsWith('TECH-') ? 'TECHNICIAN' : 'CUSTOMER');
  const itemOf = (art?: string) => {
    if (!art) return {};
    const item = items.get(art);
    if (!item) throw new Error(`Bình luận mẫu gắn món không có trên chợ: ${art}`);
    return item;
  };

  for (const [i, post] of posts.entries()) {
    const id = uuid(22, i + 1);
    const videoId = post.clip ? uuid(23, i + 1) : undefined;
    // Tải clip trước khi xét bài đã có, để thay file mẫu rồi chạy lại là điện thoại nhận bản mới.
    const clip = (kind: 'mp4' | 'jpg') =>
      upload(`nha/${post.clip}.${kind}`, `community-video/ready/${videoId}.${kind}`);
    const video = videoId && { playKey: await clip('mp4'), posterKey: await clip('jpg') };
    const category = categoryOfText(post.title, post.body);
    if (await prisma.communityPost.findUnique({ where: { id } })) {
      // Bài mẫu từ trước khi có cột loại hàng cũng được gán, để bộ lọc thấy.
      await prisma.communityPost.update({ where: { id }, data: { category } });
      continue;
    }
    const authorId = ids[post.who];
    const createdAt = new Date(Date.now() - post.hoursAgo * HOUR);
    if (video) {
      await prisma.communityVideo.create({
        data: {
          id: videoId,
          ownerId: authorId,
          status: 'READY',
          ...video,
          durationSeconds: 9,
          width: 540,
          height: 960,
        },
      });
    }
    const photoKeys = await Promise.all(
      (post.photos ?? []).map((photo, p) =>
        upload(`nha/${photo}.jpg`, `community/${authorId}/${uuid(24, i * 10 + p + 1)}.jpg`),
      ),
    );
    // Lượt thích lấy từ 64 tài khoản mẫu, lệch nhau giữa các bài để không bài nào giống bài nào.
    const fans = Array.from({ length: 64 }, (_, n) => uuid(20, ((n + i * 7) % 64) + 1));
    await prisma.communityPost.create({
      data: {
        id,
        authorId,
        authorRole: roleOf(post.who),
        topic: post.topic,
        title: post.title,
        body: post.body,
        category,
        videoId,
        photoKeys,
        viewCount: post.clip ? post.likes * 61 + i * 17 : 0,
        createdAt,
        publishedAt: createdAt,
        likes: {
          create: fans
            .filter((userId) => userId !== authorId)
            .slice(0, post.likes)
            .map((userId) => ({ userId })),
        },
      },
    });
    // Bình luận rải đều từ lúc đăng tới bây giờ, câu trả lời luôn tới sau câu được trả lời.
    const lines = (post.comments ?? []).flatMap((line) => [line, ...(line.replies ?? [])]);
    const step = (post.hoursAgo * HOUR * 0.8) / (lines.length + 1);
    let order = 0;
    const write = async (line: Omit<Line, 'replies'>, parentId?: string, replyToId?: string) => {
      order += 1;
      const row = await prisma.communityComment.create({
        data: {
          postId: id,
          authorId: ids[line.who],
          authorRole: roleOf(line.who),
          body: line.body,
          parentId,
          replyToId,
          ...itemOf(line.item),
          createdAt: new Date(createdAt.getTime() + order * step),
        },
      });
      return row.id;
    };
    for (const line of post.comments ?? []) {
      const root = await write(line);
      let last: { id: string; who: Author } | undefined;
      for (const reply of line.replies ?? []) {
        // Trả lời người vừa nói trong nhánh, trừ khi đó là chính mình.
        const target = last && last.who !== reply.who ? last.id : undefined;
        last = { id: await write(reply, root, target), who: reply.who };
      }
    }
  }
  // Khang và Linh theo dõi vài hàng xóm để mục "Đang theo dõi" cũng là chuyện đời thường.
  await prisma.socialFollow.createMany({
    data: (['ha', 'huy', 'yen', 'lan'] as const).flatMap((key) => [
      { followerId: ids.khang, followingId: ids[key] },
      { followerId: ids.linh, followingId: ids[key] },
      { followerId: ids[key], followingId: ids.khang },
    ]),
    skipDuplicates: true,
  });
  await seedChats(prisma, ids);
  console.warn(
    `Cộng đồng đời thường: ${posts.length} bài, ${posts.filter((p) => p.clip).length} video, không bài nào gắn món`,
  );
}

/**
 * Hộp thư mẫu của Khang: một cuộc với bạn bè và hai lời mời đang chờ, để trình bày chấp nhận và từ chối.
 * Cuộc đã có thì giữ nguyên, kể cả khi Khang đã trả lời lời mời.
 */
async function seedChats(prisma: PrismaClient, ids: Record<Author, string>) {
  const chats: { who: Neighbour; request: boolean; lines: [mine: boolean, body: string][] }[] = [
    {
      who: 'ha',
      request: false,
      lines: [
        [false, 'Nhà mới dọn tới đâu rồi bạn ơi?'],
        [true, 'Mới xong phòng khách, cuối tuần mình tính dọn tiếp bếp.'],
        [false, 'Dọn bếp thì ngâm nồi trước nha, đỡ cực lắm.'],
      ],
    },
    {
      who: 'vy',
      request: true,
      lines: [
        [false, 'Chào Khang, mình thấy bài khoe bàn ăn của bạn đẹp quá!'],
        [false, 'Cho mình hỏi chậu cây trên bàn là cây gì vậy?'],
      ],
    },
    {
      who: 'nhat',
      request: true,
      lines: [[false, 'Bạn hỏi giấu dây điện dưới bàn đúng không? Để mình chỉ cho.']],
    },
  ];
  for (const [i, { who, request, lines }] of chats.entries()) {
    const [userA, userB] = [ids.khang, ids[who]].sort();
    if (await prisma.directThread.findFirst({ where: { userA, userB, shopId: null } })) continue;
    // Người gửi lời mời phải đang theo dõi Khang; Khang chưa theo dõi lại.
    if (request)
      await prisma.socialFollow.createMany({
        data: { followerId: ids[who], followingId: ids.khang },
        skipDuplicates: true,
      });
    const at = (n: number) => new Date(Date.now() - (i + 1) * HOUR + n * MINUTE);
    await prisma.directThread.create({
      data: {
        userA,
        userB,
        lastMessageAt: at(lines.length - 1),
        ...(request && { requestedBy: ids[who], requestedAt: at(0) }),
        messages: {
          create: lines.map(([mine, body], n) => ({
            senderId: mine ? ids.khang : ids[who],
            clientMessageId: uuid(26, i * 10 + n + 1),
            body,
            createdAt: at(n),
          })),
        },
      },
    });
  }
}
