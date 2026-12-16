import mongoose from "mongoose";

const holidaySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Holiday name is required"],
      trim: true,
    },
    date: {
      type: Date,
      required: [true, "Holiday date is required"],
      unique: true,
    },
    description: {
      type: String,
      trim: true,
      default: "",
    },
    year: {
      type: Number,
      required: true,
    },
  },
  { timestamps: true }
);

holidaySchema.index({ year: 1 });

const Holiday = mongoose.model("Holiday", holidaySchema);

export default Holiday;
