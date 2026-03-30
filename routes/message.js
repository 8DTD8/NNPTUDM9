const express = require("express");
const mongoose = require("mongoose");
const Message = require("../models/Message");
const authMiddleware = require("../middlewares/auth");
const upload = require("../middlewares/upload");

const router = express.Router();

// Tất cả route message đều cần xác thực
router.use(authMiddleware);

// GET / - Lấy message cuối cùng của mỗi user mà user hiện tại nhắn tin
// hoặc user khác nhắn cho user hiện tại
router.get("/", async (req, res) => {
  try {
    const currentUserId = new mongoose.Types.ObjectId(req.user.id);

    const lastMessages = await Message.aggregate([
      {
        // Lọc tất cả message liên quan đến user hiện tại
        $match: {
          $or: [{ from: currentUserId }, { to: currentUserId }],
        },
      },
      {
        // Sắp xếp theo thời gian mới nhất
        $sort: { createdAt: -1 },
      },
      {
        // Tạo key để nhóm theo cặp user (không phân biệt chiều)
        $addFields: {
          conversationKey: {
            $cond: {
              if: { $lt: ["$from", "$to"] },
              then: { $concat: [{ $toString: "$from" }, "_", { $toString: "$to" }] },
              else: { $concat: [{ $toString: "$to" }, "_", { $toString: "$from" }] },
            },
          },
        },
      },
      {
        // Nhóm theo key, lấy message đầu tiên (mới nhất do đã sort)
        $group: {
          _id: "$conversationKey",
          messageId: { $first: "$_id" },
          from: { $first: "$from" },
          to: { $first: "$to" },
          contentMessage: { $first: "$contentMessage" },
          createdAt: { $first: "$createdAt" },
        },
      },
      {
        $sort: { createdAt: -1 },
      },
      {
        // Lookup thông tin user "from"
        $lookup: {
          from: "users",
          localField: "from",
          foreignField: "_id",
          as: "from",
        },
      },
      { $unwind: "$from" },
      {
        // Lookup thông tin user "to"
        $lookup: {
          from: "users",
          localField: "to",
          foreignField: "_id",
          as: "to",
        },
      },
      { $unwind: "$to" },
      {
        $project: {
          _id: "$messageId",
          "from._id": 1,
          "from.username": 1,
          "to._id": 1,
          "to.username": 1,
          contentMessage: 1,
          createdAt: 1,
        },
      },
    ]);

    res.json(lastMessages);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /:userID - Lấy toàn bộ message giữa user hiện tại và userID
router.get("/:userID", async (req, res) => {
  try {
    const currentUserId = req.user.id;
    const otherUserId = req.params.userID;

    if (!mongoose.Types.ObjectId.isValid(otherUserId)) {
      return res.status(400).json({ message: "userID không hợp lệ" });
    }

    const messages = await Message.find({
      $or: [
        { from: currentUserId, to: otherUserId },
        { from: otherUserId, to: currentUserId },
      ],
    })
      .populate("from", "username")
      .populate("to", "username")
      .sort({ createdAt: 1 });

    res.json(messages);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST / - Gửi message (hỗ trợ file và text)
router.post("/", upload.single("file"), async (req, res) => {
  try {
    const { to, content } = req.body;

    if (!to) {
      return res.status(400).json({ message: "Thiếu thông tin người nhận (to)" });
    }

    if (!mongoose.Types.ObjectId.isValid(to)) {
      return res.status(400).json({ message: "userID người nhận không hợp lệ" });
    }

    let contentMessage;

    if (req.file) {
      // Nếu có file thì type là "file", content là URL dẫn đến file
      contentMessage = {
        type: "file",
        content: `/uploads/${req.file.filename}`,
      };
    } else {
      // Nếu là text thì type là "text", content là nội dung gửi
      if (!content) {
        return res.status(400).json({ message: "Thiếu nội dung tin nhắn" });
      }
      contentMessage = {
        type: "text",
        content: content,
      };
    }

    const message = new Message({
      from: req.user.id,
      to: to,
      contentMessage: contentMessage,
    });

    await message.save();

    const populatedMessage = await Message.findById(message._id)
      .populate("from", "username")
      .populate("to", "username");

    res.status(201).json(populatedMessage);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
