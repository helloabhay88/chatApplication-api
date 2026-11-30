import multer from "multer"
import path from "path"
import userModel from "../models/user.js"
import bcrypt from "bcrypt"
import jwt from 'jsonwebtoken'
import { CloudinaryStorage } from 'multer-storage-cloudinary'
import cloudinary from "../cloudinary.js"
import nodemailer from 'nodemailer'
import SibApiV3Sdk from 'sib-api-v3-sdk';
import RefreshToken from "../models/RefreshToken.js";
import {
    signAccessToken,
    generateRefreshToken,
    setAuthCookies,
    clearAuthCookies,
    REFRESH_TOKEN_MAX_AGE_MS,
} from "../utils/authTokens.js";

// const storage = multer.diskStorage({
//     destination: (req, res, cb) => {
//         cb(null, 'public/images')
//     },
//     filename: (req, file, cb) => {
//         cb(null, file.fieldname + "_" + Date.now() + path.extname(file.originalname))
//     }
// })

const storage = new CloudinaryStorage({
    cloudinary: cloudinary,
    params: {
        folder: 'chatApplication_uploads',
        allowed_formats: ['jpg', 'png'],
        public_id: (req, file) => `${file.fieldname}-${Date.now()}`,
    },
});
export const upload = multer({ storage: storage })

async function Register(req, res) {
    try {
        let { email, password, name } = req.body
        email=email.trim().toLowerCase();
        let file;
        if (req.file) {
            file = req.file.filename
            console.log(file)
        }
        const userExist = await userModel.findOne({ email })
        if (userExist) {
            return res.status(400).json({ message: "User already exists" })
        }
        const hashpassword = await bcrypt.hash(password, 10)
        const newUser = new userModel({
            email,
            password: hashpassword,
            name,

        })
        if (file) {
            newUser.image = file
        }
        await newUser.save()
        return res.status(200).json({ message: "success" })
    } catch (error) {
        return res.status(500).json({ message: "error" + error })
    }

}

const failedAttemptsMap = new Map();

function handleFailedAttempt(key) {
    const now = Date.now();
    const record = failedAttemptsMap.get(key) || { count: 0, lockoutUntil: null };

    if (record.lockoutUntil && record.lockoutUntil <= now) {
        record.count = 0;
        record.lockoutUntil = null;
    }

    record.count += 1;
    if (record.count >= 3) {
        record.lockoutUntil = now + 60 * 1000; // Lockout for 1 minute (60,000ms)
    }
    failedAttemptsMap.set(key, record);
}

async function Login(req, res) {
    try {
        let { email, password } = req.body;
        email = email ? email.trim().toLowerCase() : "";
        const clientIp = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress;
        const attemptKey = `${clientIp}_${email}`;

        const now = Date.now();
        const record = failedAttemptsMap.get(attemptKey);

        if (record && record.lockoutUntil && record.lockoutUntil > now) {
            const secondsLeft = Math.ceil((record.lockoutUntil - now) / 1000);
            return res.status(429).json({
                message: `Too many failed login attempts. Please try again in ${secondsLeft} seconds.`
            });
        }

        const userExist = await userModel.findOne({ email });
        if (!userExist) {
            handleFailedAttempt(attemptKey);
            return res.status(400).json({ message: "Email or Password is incorrect" });
        }

        const matchPassword = await bcrypt.compare(password, userExist.password);
        if (!matchPassword) {
            handleFailedAttempt(attemptKey);
            return res.status(400).json({ message: "Invalid password" });
        }

        // Reset failed attempt count on successful login
        failedAttemptsMap.delete(attemptKey);

        const accessToken = signAccessToken(userExist._id);
        const refreshToken = generateRefreshToken();
        await RefreshToken.create({
            userId: userExist._id,
            token: refreshToken,
            expiresAt: new Date(Date.now() + REFRESH_TOKEN_MAX_AGE_MS),
        });

        setAuthCookies(res, accessToken, refreshToken);
        return res.status(200).json({
            message: "success",
            token: accessToken,
            user: { id: userExist._id, email: userExist.email, name: userExist.name },
        });
    } catch (error) {
        return res.status(500).json({ message: "error" + error });
    }

}


async function forgotPassword(req, res) {
  try {
    const { email } = req.body;

    const userExist = await userModel.findOne({ email });
    if (!userExist) {
      return res.status(400).json({ message: "User with this email does not exist" });
    }

    const secret = process.env.JWT_KEY + userExist.password;
    const token = jwt.sign(
      { id: userExist._id, email: userExist.email },
      secret,
      { expiresIn: "10m" }
    );

    const link = `https://chatapplication-api.onrender.com/reset-password/${userExist._id}/${token}`;
    console.log("Link :", link);
    /* ---------------- BREVO SETUP ---------------- */
    const client = SibApiV3Sdk.ApiClient.instance;
    const apiKey = client.authentications["api-key"];
    apiKey.apiKey = process.env.BREVO_API_KEY;

    const tranEmailApi = new SibApiV3Sdk.TransactionalEmailsApi();

    const emailData = {
      sender: {
        email: process.env.SENDER_EMAIL,
        name: process.env.SENDER_NAME
      },
      to: [{ email }],
      subject: "Password Reset Request for Socketmate",
      htmlContent: `
        <p>Hi ${userExist.name},</p>
        <p>Click the link below to reset your password:</p>
        <a href="${link}">${link}</a>
        <p>This link expires in 10 minutes.</p>
      `
    };

    await tranEmailApi.sendTransacEmail(emailData);
    console.log("Passwored reset email sent successfully to ", email);
    return res.status(200).json({
      message: "Password reset email sent successfully"
    });

  } catch (error) {
    console.error("Forgot Password Error:", error);
    return res.status(500).json({ message: "Server error" });
  }
}

async function resetPassword(req, res) {
    try {
        const { id, token } = req.params;
        const userExist = await userModel.findById(id);
        if (!userExist) {
            return res.status(400).json({ message: "User not found" });
        }
        const secret = process.env.JWT_KEY + userExist.password;
        try {
            const verify = jwt.verify(token, secret);
            console.log(verify);
            return res.redirect(
                `https://socketmate.vercel.app/reset-password/${id}/${token}`
            );

        } catch (error) {
            console.log(error);
            if (error.name === "TokenExpiredError") {
                return res.send(`
        <script>
            alert("Reset link expired. Please request a new one.");
            window.location.href = "https://socketmate.vercel.app/";
        </script>
    `);
            }
            if (error.name === "JsonWebTokenError") {
                res.send(`
                    <script>
                        alert("Invalid Link, Please request a new one.");
                        window.location.href="https://socketmate.vercel.app/";
                    </script>`)
            }
            if (error.name === "SyntaxError") {
                res.send(`
                    <script>
                        alert("Invalid Link, Please request a new one.");
                        window.location.href="https://socketmate.vercel.app/";
                    </script>`)
            }
            return res.status(400).json({ message: "invalid token" });
        }
    } catch (error) {

    }
}

async function changePassword(req, res) {
    try {
        const { id, token } = req.params;
        const { password } = req.body;
        const userExist = await userModel.findById(id);
        if (!userExist) {
            return res.status(400).json({ message: "user not found" });
        }
        const secret = process.env.JWT_KEY + userExist.password;
        try {
            jwt.verify(token, secret);
            const hashpassword = await bcrypt.hash(password, 10);
            userExist.password = hashpassword;
            await userExist.save();
            return res.status(200).json({ message: "password changed successfully" });
        }
        catch (error) {
            if (error.name === "TokenExpiredError") {
                return res.status(400).json({ message: "Reset Link Expired" })
            }
            if (error.name === "JsonWebTokenError") {
                return res.status(400).json({ message: "Invalid Token" })
            }
            console.log(error)
            return res.status(400).json({ message: "Token verification failed" })
        }
    } catch (error) {
        console.log(error)
        return res.status(500).json({ message: "error" + error })
    }
}
async function getCurrentUser(req, res) {
    try {
        const user = await userModel.findById(req.user._id).select('-password');
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }
        return res.status(200).json({ message: 'success', user });
    } catch (error) {
        console.error("Error in getCurrentUser:", error);
        return res.status(500).json({ message: "Server error" });
    }
}

async function updateProfile(req, res) {
    try {
        const userId = req.user._id;
        const { name, removeImage } = req.body;
        
        const user = await userModel.findById(userId);
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        const updateData = {};
        if (name) {
            updateData.name = name.trim();
        }
        
        if (req.file) {
            // Delete previous image from Cloudinary to free space
            if (user.image) {
                try {
                    await cloudinary.uploader.destroy(user.image);
                } catch (err) {
                    console.error("Error deleting old profile pic from Cloudinary:", err);
                }
            }
            updateData.image = req.file.filename;
        } else if (removeImage === 'true') {
            // Delete current image from Cloudinary
            if (user.image) {
                try {
                    await cloudinary.uploader.destroy(user.image);
                } catch (err) {
                    console.error("Error deleting profile pic from Cloudinary:", err);
                }
            }
            updateData.image = '';
        }

        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({ message: "Nothing to update" });
        }

        const updatedUser = await userModel.findByIdAndUpdate(
            userId,
            { $set: updateData },
            { new: true }
        ).select('-password');

        return res.status(200).json({ message: 'success', user: updatedUser });
    } catch (error) {
        console.error("Error in updateProfile:", error);
        return res.status(500).json({ message: "Server error" });
    }
}

const verify = (req, res) => {
    return res.status(200).json({ message: 'success', user: req.user })
}

const updatePublicKey = async (req, res) => {
    try {
        const { publicKey } = req.body;
        await userModel.findByIdAndUpdate(req.user._id, { $set: { publicKey } });
        return res.status(200).json({ message: 'success' });
    } catch (error) {
        console.error("Error in updatePublicKey:", error);
        return res.status(500).json({ message: "Server error" });
    }
};

const refreshAccessToken = async (req, res) => {
    try {
        const refreshToken = req.cookies?.refreshToken;
        if (!refreshToken) {
            return res.status(401).json({ message: "Missing refresh token" });
        }

        const stored = await RefreshToken.findOne({ token: refreshToken });
        if (!stored || stored.expiresAt <= new Date()) {
            if (stored) await RefreshToken.deleteOne({ _id: stored._id });
            clearAuthCookies(res);
            return res.status(401).json({ message: "Invalid or expired refresh token" });
        }

        // Rotate refresh token and issue a fresh short-lived access token
        await RefreshToken.deleteOne({ _id: stored._id });
        const newAccessToken = signAccessToken(stored.userId);
        const newRefreshToken = generateRefreshToken();
        await RefreshToken.create({
            userId: stored.userId,
            token: newRefreshToken,
            expiresAt: new Date(Date.now() + REFRESH_TOKEN_MAX_AGE_MS),
        });

        setAuthCookies(res, newAccessToken, newRefreshToken);
        return res.status(200).json({ message: "success" });
    } catch (error) {
        console.error("Error in refreshAccessToken:", error);
        return res.status(500).json({ message: "Server error" });
    }
};

const logoutUser = async (req, res) => {
    try {
        const refreshToken = req.cookies?.refreshToken;
        if (refreshToken) {
            await RefreshToken.deleteOne({ token: refreshToken });
        }
        clearAuthCookies(res);
        return res.status(200).json({ message: "success" });
    } catch (error) {
        console.error("Error in logoutUser:", error);
        return res.status(500).json({ message: "Server error" });
    }
};

export { Register, Login, verify, updatePublicKey, refreshAccessToken, logoutUser, forgotPassword, resetPassword, changePassword, getCurrentUser, updateProfile }