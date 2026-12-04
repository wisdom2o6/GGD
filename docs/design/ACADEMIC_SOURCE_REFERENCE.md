# Trích xuất FR BR và từ điển dữ liệu học thuật

Nguồn là thân bài Chương 2 của Báo cáo ĐỒ ÁN MMT.docx. Bảng dưới đây giữ mô tả, kiểu, ký hiệu và ràng buộc của nguồn. PK là khóa chính, FK là khóa ngoại, UK là khóa duy nhất, NN là NOT NULL và IDX là chỉ mục. Ảnh ERD gốc nằm trong [đối chiếu thiết kế](ACADEMIC_REQUIREMENTS_ALIGNMENT.md).

Đã trích 139 mã FR/BR và 55 bảng với 317 cột.

## Danh mục yêu cầu gốc

| Mã | Nội dung nguồn |
| --- | --- |
| FR01 | Hệ thống cho phép người dùng đăng ký tài khoản bằng tên đăng nhập, địa chỉ email và mật khẩu. |
| FR02 | Hệ thống cho phép người dùng đăng nhập bằng thông tin tài khoản đã đăng ký. |
| FR03 | Hệ thống kiểm tra tính hợp lệ của thông tin xác thực và cấp phiên truy cập cho người dùng đăng nhập thành công. |
| FR04 | Hệ thống cho phép người dùng đăng xuất và kết thúc phiên làm việc hiện tại. |
| FR05 | Hệ thống từ chối các yêu cầu truy cập vào chức năng trò chơi khi người dùng chưa được xác thực hoặc phiên truy cập không hợp lệ. |
| FR06 | Hệ thống cho phép người chơi tạo nhân vật mới với tên và hệ phái phù hợp. |
| FR07 | Hệ thống cho phép người chơi xem danh sách và lựa chọn nhân vật thuộc tài khoản của mình. |
| FR08 | Hệ thống quản lý các thuộc tính của nhân vật, bao gồm sinh lực, linh lực, sức tấn công, cấp độ và cảnh giới. |
| FR09 | Hệ thống quản lý vị trí, hướng di chuyển và trạng thái hoạt động của nhân vật trong môi trường trò chơi. |
| FR10 | Hệ thống cho phép lưu trữ và khôi phục tiến trình phát triển của nhân vật. |
| FR11 | Hệ thống cho phép máy khách thiết lập kết nối WebSocket đến máy chủ trò chơi sau khi được xác thực. |
| FR12 | Hệ thống quản lý danh sách người chơi đang kết nối và ánh xạ mỗi phiên kết nối với nhân vật tương ứng. |
| FR13 | Hệ thống cho phép máy khách gửi dữ liệu đầu vào, bao gồm thao tác di chuyển, hướng ngắm, tấn công và sử dụng kỹ năng, đến máy chủ. |
| FR14 | Hệ thống cho phép máy chủ gửi trạng thái trò chơi và các sự kiện phát sinh đến những máy khách có liên quan. |
| FR15 | Hệ thống kiểm tra tính hợp lệ, thứ tự và tần suất của các thông điệp nhận được từ máy khách. |
| FR16 | Hệ thống phát hiện tình trạng mất kết nối và cập nhật trạng thái của người chơi tương ứng. |
| FR17 | Hệ thống hỗ trợ thiết lập lại kết nối và đồng bộ trạng thái hiện tại từ máy chủ khi người chơi kết nối lại. |
| FR18 | Hệ thống cung cấp thông tin trạng thái kết nối và độ trễ mạng cho người chơi. |
| FR19 | Hệ thống cho phép nhiều người chơi tham gia cùng một khu vực trong thế giới trò chơi. |
| FR20 | Hệ thống đồng bộ vị trí, vận tốc, hướng di chuyển và độ cao của các thực thể giữa máy chủ và máy khách. |
| FR21 | Hệ thống đồng bộ trạng thái chiến đấu, sinh lực, linh lực và các hiệu ứng trạng thái của nhân vật. |
| FR22 | Hệ thống đồng bộ các sự kiện tấn công, nhận sát thương, sử dụng kỹ năng, tiêu diệt và hồi sinh thực thể. |
| FR23 | Hệ thống hỗ trợ dự đoán chuyển động phía máy khách và hiệu chỉnh trạng thái dựa trên dữ liệu được máy chủ xác nhận. |
| FR24 | Hệ thống hỗ trợ nội suy trạng thái của các thực thể từ xa nhằm giảm hiện tượng chuyển động giật do khoảng cách giữa các lần cập nhật mạng. |
| FR25 | Hệ thống sử dụng trạng thái do máy chủ xác nhận làm căn cứ cuối cùng đối với kết quả mô phỏng và chiến đấu. |
| FR26 | Hệ thống cho phép người chơi điều khiển nhân vật di chuyển theo tám hướng bằng các phím W, A, S và D. |
| FR27 | Hệ thống cho phép nhân vật thay đổi hướng ngắm và hướng tấn công theo vị trí con trỏ chuột. |
| FR28 | Hệ thống mô phỏng chuyển động của nhân vật dựa trên vận tốc, gia tốc và ma sát. |
| FR29 | Hệ thống hỗ trợ cơ chế nhảy, rơi và tiếp đất thông qua trục độ cao giả lập Z. |
| FR30 | Hệ thống hỗ trợ cơ chế lướt né (Dash), kết hợp khoảng thời gian miễn nhiễm sát thương theo quy tắc chiến đấu. |
| FR31 | Hệ thống kiểm tra va chạm giữa các thực thể, vật cản và giới hạn bản đồ. |
| FR32 | Hệ thống cập nhật trạng thái vật lý theo bước thời gian cố định với tần suất mô phỏng mục tiêu 60 TPS. |
| FR33 | Hệ thống cho phép người chơi thực hiện chuỗi tấn công cơ bản gồm ba nhịp liên tiếp. |
| FR34 | Hệ thống quản lý mỗi đòn tấn công thông qua ba giai đoạn Startup, Active và Recovery. |
| FR35 | Hệ thống xác định mục tiêu trúng đòn dựa trên vùng đánh, hướng tấn công, khoảng cách và chênh lệch độ cao giữa các thực thể. |
| FR36 | Hệ thống cho phép người chơi thực hiện cơ chế đỡ phản đòn (Parry) trong khoảng thời gian hợp lệ. |
| FR37 | Hệ thống hỗ trợ trạng thái choáng (Stagger), hạn chế khả năng hành động của mục tiêu trong một khoảng thời gian nhất định. |
| FR38 | Hệ thống cho phép hủy giai đoạn thu chiêu (Animation Cancel) bằng các hành động được quy định. |
| FR39 | Hệ thống hỗ trợ cơ chế đệm đầu vào (Input Buffering) để lưu và thực hiện hành động kế tiếp khi đủ điều kiện. |
| FR40 | Hệ thống cho phép người chơi hất tung mục tiêu, phi thân và thực hiện chuỗi tấn công trên không. |
| FR41 | Hệ thống hỗ trợ kỹ năng Lướt Xuyên Kiếm và Tam Kiếm Trận. |
| FR42 | Hệ thống quản lý mức tiêu hao linh lực, thời gian hồi chiêu và điều kiện kích hoạt kỹ năng. |
| FR43 | Hệ thống tính toán sát thương, cập nhật sinh lực và xử lý các trạng thái miễn nhiễm sát thương. |
| FR44 | Hệ thống xử lý trạng thái bị tiêu diệt và hồi sinh nhân vật theo quy tắc trò chơi. |
| FR45 | Hệ thống cung cấp môi trường thế giới mở 2D với kích thước bản đồ ban đầu là 2400 × 2400 đơn vị. |
| FR46 | Hệ thống quản lý vị trí xuất hiện, thuộc tính và trạng thái của các đối tượng kẻ địch. |
| FR47 | Hệ thống hỗ trợ các hành vi AI cơ bản, bao gồm đứng yên, phát hiện mục tiêu, truy đuổi, tấn công và quay về vị trí ban đầu. |
| FR48 | Hệ thống xử lý hành vi và trạng thái của kẻ địch tại máy chủ. |
| FR49 | Hệ thống hỗ trợ cơ chế tái xuất hiện của kẻ địch sau khi bị tiêu diệt. |
| FR50 | Hệ thống cho phép người chơi nhận điểm kinh nghiệm và phần thưởng từ các hoạt động chiến đấu hợp lệ. |
| FR51 | Hệ thống kết xuất nhân vật, kẻ địch, địa hình và hiệu ứng chiến đấu thông qua HTML5 Canvas 2D. |
| FR52 | Hệ thống cung cấp camera bám theo nhân vật và giới hạn vùng quan sát theo kích thước bản đồ. |
| FR53 | Hệ thống biểu diễn độ cao của thực thể thông qua tỷ lệ hiển thị, bóng đổ và vòng định vị mặt đất. |
| FR54 | Hệ thống hiển thị các vùng cảnh báo tấn công, vùng ảnh hưởng kỹ năng và hiệu ứng phản hồi khi xảy ra va chạm. |
| FR55 | Hệ thống hiển thị thanh sinh lực, linh lực, thông tin nhân vật và trạng thái hồi chiêu của kỹ năng. |
| FR56 | Hệ thống cung cấp bản đồ thu nhỏ để hiển thị vị trí nhân vật và các thực thể trong khu vực. |
| FR57 | Hệ thống hỗ trợ các hiệu ứng phản hồi chiến đấu như rung camera, dư ảnh và khựng hình cục bộ. |
| FR58 | Hệ thống cho phép nhân vật tích lũy kinh nghiệm và tăng cấp độ. |
| FR59 | Hệ thống quản lý ba cảnh giới ban đầu gồm Luyện Khí, Trúc Cơ và Kim Đan. |
| FR60 | Hệ thống cho phép người chơi sử dụng tài nguyên tu luyện để khai thông các nút kinh mạch. |
| FR61 | Hệ thống kiểm tra điều kiện và xử lý quá trình đột phá cảnh giới. |
| FR62 | Hệ thống cập nhật chỉ số và hình thái hiển thị của nhân vật theo tiến trình phát triển. |
| FR63 | Hệ thống quản lý danh sách vật phẩm mà nhân vật sở hữu. |
| FR64 | Hệ thống cho phép người chơi xem thông tin, sử dụng và quản lý vật phẩm trong túi đồ. |
| FR65 | Hệ thống cho phép người chơi trang bị hoặc tháo trang bị khỏi các vị trí tương ứng. |
| FR66 | Hệ thống cập nhật chỉ số nhân vật dựa trên các trang bị đang sử dụng. |
| FR67 | Hệ thống hỗ trợ cơ chế cường hóa trang bị và quản lý tài nguyên cần thiết. |
| FR68 | Hệ thống hỗ trợ trao đổi tin nhắn giữa những người chơi đang trực tuyến. |
| FR69 | Hệ thống cho phép người chơi tạo, tham gia và rời tổ đội. |
| FR70 | Hệ thống quản lý danh sách thành viên và trạng thái của tổ đội. |
| FR71 | Hệ thống hỗ trợ phối hợp chiến đấu giữa các thành viên trong cùng tổ đội. |
| FR72 | Hệ thống hỗ trợ hoạt động đột kích Boss thế giới với cơ chế chiến đấu nhiều giai đoạn. |
| FR73 | Hệ thống hỗ trợ đấu trường PvP theo hình thức 1v1 và 3v3. |
| FR74 | Hệ thống hỗ trợ ghép trận, quản lý kết quả trận đấu và điểm xếp hạng. |
| FR75 | Hệ thống hỗ trợ cơ chế cân bằng chỉ số trong đấu trường PvP. |
| FR76 | Hệ thống cho phép người chơi đăng bán và mua vật phẩm thông qua chợ giao dịch. |
| FR77 | Hệ thống quản lý lịch sử giao dịch và đảm bảo tính toàn vẹn của tài nguyên trong quá trình mua bán. |
| FR78 | Hệ thống cho phép người chơi tạo, tham gia và quản lý bang hội. |
| FR79 | Hệ thống hỗ trợ hoạt động công thành chiến và tranh đoạt khu vực tài nguyên giữa các bang hội. |
| BR01 | Tên đăng nhập và địa chỉ email phải có tính duy nhất trong hệ thống. |
| BR02 | Các trường thông tin bắt buộc không được để trống và phải đáp ứng quy định về định dạng. |
| BR03 | Mật khẩu phải được băm bằng thuật toán an toàn trước khi lưu trữ; không lưu mật khẩu dưới dạng văn bản thuần túy. |
| BR04 | Mã truy cập phải có chữ ký hợp lệ và thời hạn hiệu lực xác định. |
| BR05 | Các chức năng yêu cầu xác thực chỉ được thực hiện khi phiên truy cập còn hiệu lực. |
| BR06 | Hệ thống phải giới hạn tần suất yêu cầu đăng nhập nhằm hạn chế các hành vi dò tìm mật khẩu. |
| BR07 | Mỗi nhân vật phải thuộc về một tài khoản hợp lệ. |
| BR08 | Tên nhân vật phải có tính duy nhất trong phạm vi hệ thống. |
| BR09 | Các chỉ số ban đầu của nhân vật phải được khởi tạo tại Server dựa trên cấu hình hệ phái. |
| BR10 | Người chơi không được phép truy cập hoặc điều khiển nhân vật thuộc tài khoản khác. |
| BR11 | Chỉ phiên kết nối đã được xác thực mới được phép tham gia thế giới trò chơi. |
| BR12 | Một nhân vật chỉ được điều khiển bởi một phiên kết nối hợp lệ tại cùng một thời điểm. |
| BR13 | Vị trí xuất hiện và trạng thái ban đầu của nhân vật phải do Server xác định. |
| BR14 | Client chỉ được gửi dữ liệu điều khiển sau khi quá trình tham gia và đồng bộ ban đầu hoàn tất. |
| BR15 | Client chỉ được gửi dữ liệu đầu vào, không được trực tiếp quyết định vị trí chính thức của nhân vật. |
| BR16 | Vector di chuyển theo đường chéo phải được chuẩn hóa để đảm bảo tốc độ không vượt quá giới hạn quy định. |
| BR17 | Quá trình mô phỏng sử dụng bước thời gian cố định, độc lập với tốc độ kết xuất đồ họa. |
| BR18 | Nhân vật không được di chuyển ra ngoài giới hạn bản đồ hoặc xuyên qua vật cản không hợp lệ. |
| BR19 | Mỗi thông điệp đầu vào phải có số thứ tự để phục vụ quá trình xác nhận và hiệu chỉnh trạng thái. |
| BR20 | Trạng thái được Server xác nhận là căn cứ cuối cùng khi xảy ra sai lệch giữa các máy khách. |
| BR21 | Mỗi đòn tấn công phải được xử lý theo ba giai đoạn Startup, Active và Recovery. |
| BR22 | Vùng đánh chỉ được kích hoạt trong giai đoạn Active. |
| BR23 | Một đòn đánh thông thường không được gây sát thương lặp lại lên cùng một mục tiêu trong cùng lượt kích hoạt, trừ kỹ năng được thiết kế đánh nhiều lần. |
| BR24 | Chuỗi tấn công cơ bản gồm tối đa ba nhịp liên tiếp. |
| BR25 | Thời gian lưu dữ liệu trong Input Buffer là 150 ms. |
| BR26 | Animation Cancel chỉ được thực hiện tại giai đoạn và điều kiện được quy định. |
| BR27 | Kết quả sát thương phải được xác định tại Server; hiệu ứng Hit-stop phía Client không được làm gián đoạn vòng lặp mô phỏng của máy chủ. |
| BR28 | Cửa sổ Parry có thời lượng thiết kế là 180 ms. |
| BR29 | Parry thành công vô hiệu hóa sát thương của đòn đánh có khả năng bị phản đòn. |
| BR30 | Đối phương chịu trạng thái Stagger trong 1,3 giây nếu không có khả năng miễn nhiễm với trạng thái này. |
| BR31 | Mục tiêu đang trong trạng thái Stagger nhận thêm 50% sát thương từ các đòn đánh hợp lệ. |
| BR32 | Khi Parry thất bại, nhân vật chịu trạng thái Parry Recovery trong khoảng thời gian thiết kế 320 ms. |
| BR33 | Việc xác định Parry thành công phải dựa trên trạng thái mô phỏng tại Server, không dựa vào kết quả do Client tự khai báo. |
| BR34 | Độ cao của thực thể không được nhỏ hơn 0. |
| BR35 | Việc thay đổi tỷ lệ hiển thị theo độ cao không được làm thay đổi bán kính va chạm logic. |
| BR36 | Các đòn đánh phải đáp ứng đồng thời điều kiện va chạm trên mặt phẳng XY và ngưỡng độ cao Z. |
| BR37 | Chuỗi không chiến cơ bản gồm tối đa ba nhịp. |
| BR38 | Trong trạng thái tấn công trên không phù hợp, trọng lực được điều chỉnh còn 22% so với trọng lực thông thường. |
| BR39 | Các trạng thái hất tung, phi thân và tiếp đất phải được xác định thông qua mô phỏng phía Server. |
| BR40 | Các thông số sát thương, phạm vi, chi phí linh lực và thời gian hồi chiêu phải được quản lý thông qua cấu hình kỹ năng. |
| BR41 | Client không được phép tự xác định sát thương hoặc chi phí sử dụng kỹ năng. |
| BR42 | Linh lực của nhân vật không được nhỏ hơn 0 hoặc vượt quá giá trị tối đa. |
| BR43 | Thời gian hồi chiêu được quản lý theo thời gian mô phỏng của Server. |
| BR44 | Một yêu cầu kích hoạt kỹ năng đã được xử lý không được thực hiện lặp lại do nhận thông điệp trùng. |
| BR45 | Toàn bộ hành vi AI của kẻ địch có ảnh hưởng đến kết quả trò chơi phải được xử lý tại Server. |
| BR46 | Kẻ địch chỉ thực hiện hành động tấn công khi đáp ứng điều kiện về phạm vi, trạng thái và thời gian hồi chiêu. |
| BR47 | Một thực thể có sinh lực bằng 0 không được tiếp tục thực hiện hành động chiến đấu thông thường. |
| BR48 | Mỗi sự kiện tiêu diệt chỉ được xử lý cấp phần thưởng một lần. |
| BR49 | Phần thưởng phải được xác định dựa trên dữ liệu chiến đấu được Server ghi nhận. |
| BR50 | Thời gian và vị trí tái xuất hiện của kẻ địch được quản lý bằng cấu hình phía Server. |
| BR51 | Sinh lực của nhân vật phải nằm trong khoảng từ 0 đến giá trị sinh lực tối đa. |
| BR52 | Nhân vật ở trạng thái Dead không được phép di chuyển, tấn công hoặc sử dụng kỹ năng thông thường. |
| BR53 | Vị trí, thời điểm và chỉ số sau khi hồi sinh phải do Server xác định. |
| BR54 | Yêu cầu hồi sinh chỉ được thực hiện khi nhân vật đáp ứng đầy đủ các điều kiện quy định. |
| BR55 | Hệ thống phải có cơ chế phát hiện kết nối không còn hoạt động. |
| BR56 | Việc khôi phục phiên chơi phải kiểm tra thông tin xác thực và quyền sở hữu nhân vật. |
| BR57 | Dữ liệu đầu vào chiến đấu đã hết hiệu lực trong thời gian mất kết nối không được gửi lại và thực hiện hàng loạt. |
| BR58 | Mất kết nối không được sử dụng như một cơ chế tự động miễn nhiễm sát thương hoặc thay đổi kết quả chiến đấu. |
| BR59 | Trạng thái sau khi khôi phục kết nối phải dựa trên dữ liệu hiện tại của Server. |
| BR60 | Quá trình kết nối lại không được tạo ra nhiều thực thể hoặc nhiều phiên điều khiển đồng thời cho cùng một nhân vật. |

## Định nghĩa bảng gốc

### accounts

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã tài khoản |
| username | VARCHAR(32) | UK, NN | Tên đăng nhập |
| email | VARCHAR(254) | UK, NN | Địa chỉ email |
| password_hash | TEXT | NN | Mật khẩu đã băm |
| status | VARCHAR(20) | DEFAULT ACTIVE | Trạng thái tài khoản |
| created_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm tạo |
| updated_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm cập nhật |

### auth_sessions

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã phiên xác thực |
| account_id | UUID | FK, IDX | Tài khoản sở hữu |
| refresh_token_hash | TEXT | UK, NN | Giá trị băm mã gia hạn |
| expires_at | TIMESTAMPTZ | NN | Thời điểm hết hạn |
| revoked_at | TIMESTAMPTZ | NULL | Thời điểm thu hồi |
| created_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm tạo phiên |

### character_classes

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | INTEGER | PK | Mã hệ phái |
| code | VARCHAR(32) | UK, NN | Mã định danh hệ phái |
| name | VARCHAR(64) | NN | Tên hệ phái |
| description | TEXT | NULL | Mô tả đặc điểm |

### realms

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | INTEGER | PK | Mã cảnh giới |
| code | VARCHAR(32) | UK, NN | Mã định danh |
| name | VARCHAR(64) | NN | Tên cảnh giới |
| rank_order | INTEGER | UK, CHECK > 0 | Thứ tự cảnh giới |
| max_stage | INTEGER | CHECK > 0 | Số tầng tối đa |

### characters

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã nhân vật |
| account_id | UUID | FK, IDX | Tài khoản sở hữu |
| class_id | INTEGER | FK | Hệ phái |
| realm_id | INTEGER | FK | Cảnh giới hiện tại |
| map_id | UUID | FK | Bản đồ lưu gần nhất |
| name | VARCHAR(32) | UK, NN | Tên nhân vật |
| level | INTEGER | DEFAULT 1 | Cấp độ |
| experience | BIGINT | DEFAULT 0 | Điểm kinh nghiệm |
| realm_stage | INTEGER | DEFAULT 1 | Tầng cảnh giới |
| saved_x | DOUBLE PRECISION | NN | Tọa độ X đã lưu |
| saved_y | DOUBLE PRECISION | NN | Tọa độ Y đã lưu |
| version | INTEGER | DEFAULT 0 | Phiên bản dữ liệu |
| created_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm tạo |
| updated_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm cập nhật |

### character_stats

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| character_id | UUID | PK, FK | Mã nhân vật |
| base_hp | INTEGER | CHECK > 0 | Sinh lực cơ bản tối đa |
| base_mp | INTEGER | CHECK >= 0 | Linh lực cơ bản tối đa |
| base_attack | INTEGER | CHECK >= 0 | Sức tấn công cơ bản |
| base_defense | INTEGER | CHECK >= 0 | Phòng thủ cơ bản |
| critical_rate | NUMERIC(5,4) | DEFAULT 0 | Tỷ lệ chí mạng |
| critical_damage | NUMERIC(6,3) | DEFAULT 1.5 | Hệ số sát thương chí mạng |
| move_speed | DOUBLE PRECISION | CHECK > 0 | Tốc độ di chuyển cơ bản |

### currencies

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | INTEGER | PK | Mã tiền tệ |
| code | VARCHAR(32) | UK, NN | Mã định danh |
| name | VARCHAR(64) | NN | Tên tiền tệ |

### character_wallets

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| character_id | UUID | PK, FK | Mã nhân vật |
| currency_id | INTEGER | PK, FK | Loại tiền tệ |
| balance | BIGINT | DEFAULT 0, CHECK >= 0 | Số dư hiện tại |

### maps

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã bản đồ |
| code | VARCHAR(32) | UK | Mã định danh |
| name | VARCHAR(100) | NN | Tên bản đồ |
| width | INTEGER | CHECK > 0 | Chiều rộng |
| height | INTEGER | CHECK > 0 | Chiều cao |
| map_type | VARCHAR(24) | NN | Loại bản đồ |
| is_active | BOOLEAN | DEFAULT TRUE | Trạng thái hoạt động |

### spawn_points

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã vị trí |
| map_id | UUID | FK, IDX | Bản đồ tương ứng |
| spawn_type | VARCHAR(24) | NN | Loại điểm xuất hiện |
| position_x | DOUBLE PRECISION | NN | Tọa độ X |
| position_y | DOUBLE PRECISION | NN | Tọa độ Y |

### enemy_definitions

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã mẫu kẻ địch |
| code | VARCHAR(32) | UK | Mã định danh |
| name | VARCHAR(100) | NN | Tên kẻ địch |
| level | INTEGER | CHECK > 0 | Cấp độ |
| max_hp | INTEGER | CHECK > 0 | Sinh lực tối đa |
| attack | INTEGER | CHECK >= 0 | Sức tấn công |
| defense | INTEGER | CHECK >= 0 | Phòng thủ |
| move_speed | DOUBLE PRECISION | CHECK >= 0 | Tốc độ di chuyển |
| aggro_range | DOUBLE PRECISION | CHECK >= 0 | Phạm vi phát hiện |
| attack_range | DOUBLE PRECISION | CHECK > 0 | Phạm vi tấn công |
| experience_reward | INTEGER | CHECK >= 0 | Kinh nghiệm nhận được |

### enemy_spawns

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã cấu hình xuất hiện |
| map_id | UUID | FK, IDX | Bản đồ |
| enemy_definition_id | UUID | FK | Mẫu kẻ địch |
| position_x | DOUBLE PRECISION | NN | Tọa độ X |
| position_y | DOUBLE PRECISION | NN | Tọa độ Y |
| respawn_seconds | INTEGER | CHECK > 0 | Thời gian tái xuất hiện |
| spawn_count | INTEGER | DEFAULT 1 | Số lượng thực thể |

### loot_tables

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã bảng phần thưởng |
| enemy_definition_id | UUID | FK, IDX | Mẫu kẻ địch |
| name | VARCHAR(100) | NN | Tên nhóm phần thưởng |

### loot_entries

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã phần thưởng |
| loot_table_id | UUID | FK, IDX | Nhóm phần thưởng |
| item_definition_id | UUID | FK | Mẫu vật phẩm |
| drop_rate | NUMERIC(7,6) | CHECK từ 0 đến 1 | Xác suất rơi |
| min_quantity | INTEGER | CHECK > 0 | Số lượng tối thiểu |
| max_quantity | INTEGER | NN | Số lượng tối đa |

### reward_grants

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã lần cấp thưởng |
| character_id | UUID | FK, IDX | Nhân vật nhận thưởng |
| event_id | UUID | NN | Mã sự kiện nguồn |
| source_type | VARCHAR(24) | NN | Loại hoạt động |
| experience_amount | BIGINT | DEFAULT 0 | Kinh nghiệm được cấp |
| granted_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm cấp thưởng |

### reward_grant_items

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã chi tiết |
| reward_grant_id | UUID | FK, IDX | Lần cấp thưởng |
| item_definition_id | UUID | FK | Mẫu vật phẩm |
| quantity | INTEGER | CHECK > 0 | Số lượng được cấp |

### reward_grant_currencies

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| reward_grant_id | UUID | PK, FK | Lần cấp thưởng |
| currency_id | INTEGER | PK, FK | Loại tiền tệ |
| amount | BIGINT | CHECK > 0 | Số tiền được cấp |

### realm_requirements

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã điều kiện |
| realm_id | INTEGER | FK | Cảnh giới đích |
| target_stage | INTEGER | CHECK > 0 | Tầng cần đạt |
| required_level | INTEGER | CHECK > 0 | Cấp độ yêu cầu |
| cultivation_cost | BIGINT | CHECK >= 0 | Chi phí tu luyện |
| success_rate | NUMERIC(5,4) | CHECK từ 0 đến 1 | Tỷ lệ thành công |

### meridian_nodes

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã nút kinh mạch |
| code | VARCHAR(32) | UK | Mã định danh |
| name | VARCHAR(100) | NN | Tên kinh mạch |
| required_realm_id | INTEGER | FK | Cảnh giới yêu cầu |
| max_level | INTEGER | CHECK > 0 | Cấp độ tối đa |
| base_cost | BIGINT | CHECK >= 0 | Chi phí cơ bản |

### meridian_requirements

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| node_id | UUID | PK, FK | Nút cần mở |
| prerequisite_node_id | UUID | PK, FK | Nút điều kiện |
| required_node_level | INTEGER | CHECK > 0 | Cấp độ yêu cầu |

### meridian_bonuses

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã thuộc tính bổ sung |
| node_id | UUID | FK | Nút kinh mạch |
| stat_type | VARCHAR(32) | NN | Loại chỉ số |
| bonus_per_level | NUMERIC(16,6) | NN | Giá trị tăng mỗi cấp |
| modifier_type | VARCHAR(16) | NN | Cộng trực tiếp hoặc hệ số |

### character_meridians

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| character_id | UUID | PK, FK | Mã nhân vật |
| node_id | UUID | PK, FK | Nút kinh mạch |
| unlocked_level | INTEGER | CHECK > 0 | Cấp độ đã mở |
| updated_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm cập nhật |

### skill_definitions

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã kỹ năng |
| code | VARCHAR(32) | UK | Mã định danh |
| name | VARCHAR(100) | NN | Tên kỹ năng |
| required_realm_id | INTEGER | FK | Cảnh giới yêu cầu |
| max_level | INTEGER | CHECK > 0 | Cấp độ tối đa |
| description | TEXT | NULL | Mô tả kỹ năng |

### class_skills

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| class_id | INTEGER | PK, FK | Mã hệ phái |
| skill_id | UUID | PK, FK | Mã kỹ năng |

### character_skills

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| character_id | UUID | PK, FK | Mã nhân vật |
| skill_id | UUID | PK, FK | Mã kỹ năng |
| skill_level | INTEGER | DEFAULT 1 | Cấp độ kỹ năng |
| unlocked_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm mở khóa |

### character_skill_slots

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| character_id | UUID | PK, FK | Mã nhân vật |
| slot_index | INTEGER | PK, CHECK > 0 | Vị trí kỹ năng |
| skill_id | UUID | FK | Kỹ năng được gán |

### item_definitions

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã mẫu vật phẩm |
| code | VARCHAR(32) | UK | Mã định danh |
| name | VARCHAR(100) | NN | Tên vật phẩm |
| item_type | VARCHAR(24) | NN | Loại vật phẩm |
| rarity | VARCHAR(20) | NN | Độ hiếm |
| max_stack | INTEGER | DEFAULT 1 | Số lượng xếp chồng tối đa |
| required_level | INTEGER | DEFAULT 1 | Cấp độ sử dụng |
| tradable | BOOLEAN | DEFAULT TRUE | Khả năng giao dịch |

### item_stat_modifiers

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã chỉ số bổ sung |
| item_definition_id | UUID | FK, IDX | Mẫu vật phẩm |
| stat_type | VARCHAR(32) | NN | Loại chỉ số |
| value | NUMERIC(16,6) | NN | Giá trị chỉ số |
| modifier_type | VARCHAR(16) | NN | Phương thức điều chỉnh |

### inventory_items

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã vật phẩm sở hữu |
| character_id | UUID | FK, IDX | Chủ sở hữu |
| item_definition_id | UUID | FK | Mẫu vật phẩm |
| quantity | INTEGER | CHECK > 0 | Số lượng |
| slot_index | INTEGER | NULL | Vị trí túi đồ |
| enhancement_level | INTEGER | DEFAULT 0 | Cấp cường hóa |
| item_status | VARCHAR(20) | DEFAULT AVAILABLE | Trạng thái vật phẩm |
| acquired_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm nhận |

### equipment_slots

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | INTEGER | PK | Mã vị trí trang bị |
| code | VARCHAR(32) | UK | Mã định danh |
| name | VARCHAR(64) | NN | Tên vị trí |

### item_allowed_slots

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| item_definition_id | UUID | PK, FK | Mẫu vật phẩm |
| equipment_slot_id | INTEGER | PK, FK | Vị trí được phép |

### character_equipment

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| character_id | UUID | PK, FK | Mã nhân vật |
| equipment_slot_id | INTEGER | PK, FK | Vị trí trang bị |
| inventory_item_id | UUID | FK, UK | Vật phẩm được trang bị |
| equipped_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm trang bị |

### enhancement_logs

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã lần cường hóa |
| character_id | UUID | FK, IDX | Người thực hiện |
| inventory_item_id | UUID | FK, NULL | Vật phẩm được cường hóa |
| previous_level | INTEGER | NN | Cấp độ trước đó |
| resulting_level | INTEGER | NN | Cấp độ sau xử lý |
| success | BOOLEAN | NN | Kết quả cường hóa |
| created_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm thực hiện |

### parties

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã tổ đội |
| leader_id | UUID | FK | Trưởng nhóm |
| status | VARCHAR(20) | DEFAULT ACTIVE | Trạng thái tổ đội |
| max_members | INTEGER | CHECK > 0 | Số thành viên tối đa |
| created_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm tạo |

### party_members

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| party_id | UUID | PK, FK | Mã tổ đội |
| character_id | UUID | PK, FK, UK | Mã thành viên |
| joined_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm tham gia |

### party_invitations

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã lời mời |
| party_id | UUID | FK | Mã tổ đội |
| inviter_id | UUID | FK | Người gửi lời mời |
| invitee_id | UUID | FK | Người nhận lời mời |
| status | VARCHAR(20) | DEFAULT PENDING | Trạng thái |
| expires_at | TIMESTAMPTZ | NN | Thời điểm hết hạn |

### chat_channels

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã kênh |
| channel_type | VARCHAR(20) | NN | Loại kênh |
| name | VARCHAR(100) | NN | Tên kênh |
| party_id | UUID | FK, UK, NULL | Tổ đội tương ứng |
| guild_id | UUID | FK, UK, NULL | Bang hội tương ứng |

### chat_messages

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã tin nhắn |
| channel_id | UUID | FK, IDX | Kênh trò chuyện |
| sender_id | UUID | FK, NULL | Người gửi |
| content | TEXT | NN | Nội dung tin nhắn |
| sent_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm gửi |

### boss_raids

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã phiên đột kích |
| enemy_definition_id | UUID | FK | Mẫu Boss |
| map_id | UUID | FK | Bản đồ |
| status | VARCHAR(20) | NN | Trạng thái hoạt động |
| scheduled_at | TIMESTAMPTZ | NN | Thời điểm dự kiến |
| started_at | TIMESTAMPTZ | NULL | Thời điểm bắt đầu |
| ended_at | TIMESTAMPTZ | NULL | Thời điểm kết thúc |

### raid_participants

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| raid_id | UUID | PK, FK | Phiên đột kích |
| character_id | UUID | PK, FK | Nhân vật tham gia |
| damage_dealt | BIGINT | DEFAULT 0 | Tổng sát thương |
| healing_done | BIGINT | DEFAULT 0 | Tổng hồi phục |
| successful_parries | INTEGER | DEFAULT 0 | Số lần Parry thành công |
| final_rank | INTEGER | NULL | Thứ hạng đóng góp |
| joined_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm tham gia |

### pvp_seasons

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã mùa giải |
| name | VARCHAR(100) | NN | Tên mùa giải |
| starts_at | TIMESTAMPTZ | NN | Thời điểm bắt đầu |
| ends_at | TIMESTAMPTZ | NN | Thời điểm kết thúc |

### pvp_matches

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã trận đấu |
| season_id | UUID | FK | Mùa giải |
| map_id | UUID | FK | Bản đồ đấu trường |
| match_mode | VARCHAR(20) | NN | Chế độ 1v1 hoặc 3v3 |
| status | VARCHAR(20) | NN | Trạng thái trận đấu |
| winner_team | INTEGER | NULL | Đội chiến thắng |
| started_at | TIMESTAMPTZ | NULL | Thời điểm bắt đầu |
| ended_at | TIMESTAMPTZ | NULL | Thời điểm kết thúc |

### match_participants

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| match_id | UUID | PK, FK | Mã trận đấu |
| character_id | UUID | PK, FK | Mã nhân vật |
| team_number | INTEGER | CHECK thuộc 1, 2 | Số hiệu đội |
| kills | INTEGER | DEFAULT 0 | Số lần hạ gục |
| deaths | INTEGER | DEFAULT 0 | Số lần bị hạ gục |
| assists | INTEGER | DEFAULT 0 | Số lần hỗ trợ |
| damage_dealt | BIGINT | DEFAULT 0 | Tổng sát thương |
| rating_before | INTEGER | NN | Điểm trước trận |
| rating_after | INTEGER | NULL | Điểm sau trận |
| result | VARCHAR(16) | NULL | Kết quả cá nhân |

### pvp_ratings

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| season_id | UUID | PK, FK | Mùa giải |
| character_id | UUID | PK, FK | Nhân vật |
| match_mode | VARCHAR(20) | PK | Chế độ đấu |
| rating | INTEGER | CHECK >= 0 | Điểm xếp hạng |
| wins | INTEGER | DEFAULT 0 | Số trận thắng |
| losses | INTEGER | DEFAULT 0 | Số trận thua |
| draws | INTEGER | DEFAULT 0 | Số trận hòa |

### market_listings

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã đơn đăng bán |
| seller_id | UUID | FK, IDX | Người bán |
| escrow_item_id | UUID | FK, NULL | Vật phẩm đang bị khóa |
| item_definition_id | UUID | FK, IDX | Mẫu vật phẩm |
| currency_id | INTEGER | FK | Loại tiền tệ |
| initial_quantity | INTEGER | CHECK > 0 | Số lượng ban đầu |
| remaining_quantity | INTEGER | CHECK >= 0 | Số lượng còn lại |
| unit_price | BIGINT | CHECK > 0 | Đơn giá |
| status | VARCHAR(20) | NN | Trạng thái đơn bán |
| created_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm đăng |
| expires_at | TIMESTAMPTZ | NN | Thời điểm hết hạn |

### market_transactions

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã giao dịch |
| listing_id | UUID | FK, IDX | Đơn đăng bán |
| buyer_id | UUID | FK, IDX | Người mua |
| request_id | UUID | NN | Mã yêu cầu chống trùng |
| quantity | INTEGER | CHECK > 0 | Số lượng đã mua |
| unit_price | BIGINT | CHECK > 0 | Đơn giá |
| gross_amount | BIGINT | NN | Tổng giá trị |
| tax_amount | BIGINT | CHECK >= 0 | Tiền thuế |
| net_amount | BIGINT | CHECK >= 0 | Số tiền người bán nhận |
| created_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm giao dịch |

### market_price_history

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| item_definition_id | UUID | PK, FK | Mẫu vật phẩm |
| currency_id | INTEGER | PK, FK | Loại tiền tệ |
| price_date | DATE | PK | Ngày thống kê |
| min_price | BIGINT | NN | Giá thấp nhất |
| max_price | BIGINT | NN | Giá cao nhất |
| average_price | NUMERIC(24,4) | NN | Giá trung bình |
| traded_quantity | BIGINT | CHECK >= 0 | Khối lượng giao dịch |

### guilds

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã bang hội |
| name | VARCHAR(64) | UK | Tên bang hội |
| tag | VARCHAR(12) | UK | Tên viết tắt |
| description | TEXT | NULL | Mô tả |
| level | INTEGER | DEFAULT 1 | Cấp độ bang hội |
| created_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm thành lập |

### guild_members

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| guild_id | UUID | PK, FK | Mã bang hội |
| character_id | UUID | PK, FK, UK | Mã thành viên |
| role | VARCHAR(20) | DEFAULT MEMBER | Vai trò |
| contribution | BIGINT | DEFAULT 0 | Điểm đóng góp |
| joined_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm gia nhập |

### guild_applications

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã yêu cầu |
| guild_id | UUID | FK | Bang hội |
| character_id | UUID | FK | Người đăng ký |
| status | VARCHAR(20) | DEFAULT PENDING | Trạng thái |
| created_at | TIMESTAMPTZ | DEFAULT NOW() | Thời điểm gửi |

### guild_wallets

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| guild_id | UUID | PK, FK | Mã bang hội |
| currency_id | INTEGER | PK, FK | Loại tiền tệ |
| balance | BIGINT | DEFAULT 0 | Số dư tài nguyên |

### territories

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã lãnh thổ |
| code | VARCHAR(32) | UK | Mã định danh |
| name | VARCHAR(100) | NN | Tên khu vực |
| hex_q | INTEGER | NN | Tọa độ lục giác q |
| hex_r | INTEGER | NN | Tọa độ lục giác r |
| owner_guild_id | UUID | FK, NULL | Bang hội sở hữu |
| resource_level | INTEGER | CHECK > 0 | Cấp tài nguyên |

### siege_events

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| id | UUID | PK | Mã phiên công thành |
| territory_id | UUID | FK | Lãnh thổ tranh chấp |
| defending_guild_id | UUID | FK, NULL | Bang hội phòng thủ |
| winning_guild_id | UUID | FK, NULL | Bang hội chiến thắng |
| status | VARCHAR(20) | NN | Trạng thái |
| scheduled_at | TIMESTAMPTZ | NN | Thời gian dự kiến |
| started_at | TIMESTAMPTZ | NULL | Thời điểm bắt đầu |
| ended_at | TIMESTAMPTZ | NULL | Thời điểm kết thúc |

### siege_participants

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| siege_event_id | UUID | PK, FK | Phiên công thành |
| guild_id | UUID | PK, FK | Bang hội tham gia |
| score | BIGINT | DEFAULT 0 | Điểm chiến đấu |
| result | VARCHAR(20) | NULL | Kết quả hoạt động |

### siege_player_results

| Tên trường | Kiểu dữ liệu | Ràng buộc | Mô tả |
| --- | --- | --- | --- |
| siege_event_id | UUID | PK, FK | Phiên công thành |
| character_id | UUID | PK, FK | Nhân vật tham gia |
| guild_id | UUID | FK | Bang hội đại diện |
| kills | INTEGER | DEFAULT 0 | Số lần hạ gục |
| deaths | INTEGER | DEFAULT 0 | Số lần bị hạ gục |
| contribution | BIGINT | DEFAULT 0 | Điểm đóng góp |
