---
title: Transformer 核心架构与注意力机制数学笔记
date: 2026-12-25
category: 深度学习与大模型
tags: [Transformer, Attention, RoPE, FlashAttention]
summary: 系统梳理 Scaled Dot-Product Attention、多头注意力、RMSNorm、旋转位置编码（RoPE）以及 FlashAttention IO 复杂度的核心数学推导与 PyTorch 精简实现。
---

## 1. Scaled Dot-Product Attention 缩放点积注意力

给定输入序列隐状态矩阵 $X \in \mathbb{R}^{N \times d_{\text{model}}}$，通过线性投影得到查询（Query）、键（Key）和值（Value）：

$$
Q = XW_Q, \quad K = XW_K, \quad V = XW_V
$$

其中 $Q, K \in \mathbb{R}^{N \times d_k}$，$V \in \mathbb{R}^{N \times d_v}$。标准缩放点积注意力定义为：

$$
\text{Attention}(Q, K, V) = \text{softmax}\left(\frac{QK^\top}{\sqrt{d_k}} + M\right)V
$$

- **为何除以 $\sqrt{d_k}$？** 假设 $q_i, k_j \sim \mathcal{N}(0, 1)$ 且各分量独立，则内积 $q_i^\top k_j$ 的均值为 $0$、方差为 $d_k$。当 $d_k$ 较大时，点积绝对值过大，会将 $\text{softmax}$ 推入饱和区导致梯度趋近于 $0$。缩放因子 $\frac{1}{\sqrt{d_k}}$ 使方差重新归一化为 $1$。
- **因果掩码 $M$**：在自回归 Decoder 中，$M_{ij} = 0$（当 $j \le i$）且 $M_{ij} = -\infty$（当 $j > i$），保证位置 $i$ 无法泄露未来 token 信息。

---

## 2. Multi-Head & Grouped-Query Attention (MHA / GQA)

多头注意力将表示子空间拆分为 $h$ 个并行注意力头：

$$
\text{MHA}(Q, K, V) = \text{Concat}(\text{head}_1, \dots, \text{head}_h)W_O, \quad \text{head}_i = \text{Attention}(XW_Q^{(i)}, XW_K^{(i)}, XW_V^{(i)})
$$

在现代大模型（如 LLaMA / Gemma / Qwen 系列）推理优化中，普遍采用 **GQA（Grouped-Query Attention）**：将 $h_q$ 个查询头划分为 $h_{kv}$ 组共享同一套 Key/Value 投影（$h_{kv} \ll h_q$），在几乎不损失精度的前提下将解码期 KV Cache 显存与访存带宽开销降低至 $\frac{h_{kv}}{h_q}$。

---

## 3. RoPE 旋转位置编码核心推导

为了在注意力点积中自然编码**相对位置** $(m - n)$，RoPE 对第 $m$ 个位置的二维分量对 $(x_{2i}, x_{2i+1})$ 施加旋转矩阵 $R_{\Theta, m}$：

$$
R_{\theta_i, m} = \begin{pmatrix}
\cos(m\theta_i) & -\sin(m\theta_i) \\
\sin(m\theta_i) & \cos(m\theta_i)
\end{pmatrix}, \quad \theta_i = 10000^{-2i / d}
$$

由于旋转矩阵满足正交群性质 $R_{\Theta, m}^\top R_{\Theta, n} = R_{\Theta, n-m}$，查询向量与键向量的内积天然仅依赖于相对距离 $(n - m)$：

$$
\langle R_{\Theta, m} q_m, R_{\Theta, n} k_n \rangle = q_m^\top R_{\Theta, n-m} k_n
$$

---

## 4. RMSNorm 与 FlashAttention IO 复杂度

### 4.1 RMSNorm
相较 LayerNorm，RMSNorm 省去了均值中心化步骤，仅按均方根缩放：

$$
\text{RMSNorm}(x) = \frac{x}{\sqrt{\frac{1}{d}\sum_{i=1}^{d} x_i^2 + \varepsilon}} \odot \gamma
$$

### 4.2 FlashAttention 核心思想
标准注意力需要把 $N \times N$ 的注意力矩阵 $S = QK^\top$ 与 $P = \text{softmax}(S)$ 反复读写至 GPU 高带宽显存（HBM），IO 复杂度为 $\mathcal{O}(Nd + N^2)$。
FlashAttention 通过 **分块（Tiling）** + **在线 Softmax（Online Softmax）** 将计算融合在片上 SRAM 中完成，无需物化完整 $N \times N$ 矩阵，将 HBM 读写复杂度降至：

$$
\mathcal{O}\left(\frac{N^2 d^2}{M_{\text{SRAM}}}\right)
$$

---

## 5. PyTorch 精简实现（含 GQA 与 Causal Mask）

```python
import math
import torch
import torch.nn as nn
import torch.nn.functional as F


class GroupedQueryAttention(nn.Module):
    def __init__(self, d_model: int, n_heads: int, n_kv_heads: int) -> None:
        super().__init__()
        assert d_model % n_heads == 0
        assert n_heads % n_kv_heads == 0
        self.n_heads = n_heads
        self.n_kv_heads = n_kv_heads
        self.head_dim = d_model // n_heads
        self.kv_repeat = n_heads // n_kv_heads

        self.wq = nn.Linear(d_model, n_heads * self.head_dim, bias=False)
        self.wk = nn.Linear(d_model, n_kv_heads * self.head_dim, bias=False)
        self.wv = nn.Linear(d_model, n_kv_heads * self.head_dim, bias=False)
        self.wo = nn.Linear(d_model, d_model, bias=False)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        bsz, seq_len, _ = x.shape
        q = self.wq(x).view(bsz, seq_len, self.n_heads, self.head_dim).transpose(1, 2)
        k = self.wk(x).view(bsz, seq_len, self.n_kv_heads, self.head_dim).transpose(1, 2)
        v = self.wv(x).view(bsz, seq_len, self.n_kv_heads, self.head_dim).transpose(1, 2)

        # Broadcast KV heads to match Query heads
        k = k.repeat_interleave(self.kv_repeat, dim=1)
        v = v.repeat_interleave(self.kv_repeat, dim=1)

        scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.head_dim)
        causal_mask = torch.triu(
            torch.full((seq_len, seq_len), float("-inf"), device=x.device),
            diagonal=1,
        )
        attn = F.softmax(scores + causal_mask, dim=-1)
        out = torch.matmul(attn, v).transpose(1, 2).contiguous().view(bsz, seq_len, -1)
        return self.wo(out)
```
